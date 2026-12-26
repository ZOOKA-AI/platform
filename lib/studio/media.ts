import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { InferSelectModel } from "drizzle-orm";
import { and, desc, eq, sql, sum } from "drizzle-orm";

import { db } from "@/lib/db/queries";
import { studioAsset as schemaStudioAsset } from "@/lib/db/schema";
import {
  AUDIO_PROXY_LIMIT,
  studioAudioType,
} from "@/lib/studio/audio-upload-type";
import { StudioError } from "@/lib/studio/errors";
import { readImageSize } from "@/lib/studio/image-size";
import {
  processFailure,
  recordStudioFailure,
  withStudioJob,
} from "@/lib/studio/job-diagnostics";
import {
  assertDurableStorageConfigured,
  assertDurableStoragePath,
  deleteStoredBytes,
  materialize,
  persistBytes,
  persistFile,
  readStoredBytes,
  studioBlobPathname,
  withScratch,
} from "@/lib/studio/storage";

export { StudioError } from "@/lib/studio/errors";

const run = promisify(execFile);

/**
 * The studio's media layer: real files, real ffmpeg, real bytes back.
 *
 * Nothing here calls a generative provider. Every operation is deterministic and reproducible from
 * the stored operation parameters, which is why the panel can honestly say what produced an asset.
 * The bytes live in private Vercel Blob under `<organizationId>/studio-media/<assetId>`, recorded on the
 * row as `blob:<pathname>` (see storage.ts). The path is computed from the row, never accepted from a
 * request, so an id from another workspace leads nowhere. Engines work on scratch copies that are
 * deleted when the operation ends.
 */

export type AssetKind = "image" | "video" | "audio";

const LIMITS: Record<AssetKind, number> = {
  image: 20 * 1024 * 1024,
  video: 220 * 1024 * 1024,
  audio: 40 * 1024 * 1024,
};

const MIME: Record<string, { kind: AssetKind; ext: string }> = {
  "image/png": { kind: "image", ext: ".png" },
  "image/jpeg": { kind: "image", ext: ".jpg" },
  "image/webp": { kind: "image", ext: ".webp" },
  "video/mp4": { kind: "video", ext: ".mp4" },
  "video/webm": { kind: "video", ext: ".webm" },
  "video/quicktime": { kind: "video", ext: ".mov" },
  "audio/mpeg": { kind: "audio", ext: ".mp3" },
  "audio/wav": { kind: "audio", ext: ".wav" },
  "audio/mp4": { kind: "audio", ext: ".m4a" },
};

export function acceptUpload(input: {
  mimeType: string;
  bytes: number;
  fileName?: string;
}) {
  const mimeType =
    studioAudioType(input.mimeType, input.fileName) ??
    input.mimeType.toLowerCase().split(";")[0].trim();
  const known = Object.hasOwn(MIME, mimeType) ? MIME[mimeType] : null;
  if (!known) {
    throw new StudioError("unsupported_type", input.mimeType);
  }
  if (!Number.isSafeInteger(input.bytes) || input.bytes <= 0) {
    throw new StudioError("empty_file");
  }
  if (input.bytes > LIMITS[known.kind]) {
    throw new StudioError("file_too_large", `${input.bytes}`);
  }
  return { ...known, mimeType };
}

async function ffprobeJson(path: string) {
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        path,
      ],
      { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }
    );
    return JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
      format?: { duration?: string };
    };
  } catch (error) {
    throw new StudioError(processFailure(error, "unreadable_media"));
  }
}

/** Dimensions and duration read from the file itself, not from the client. */
export async function inspect(path: string): Promise<{
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
}> {
  const probe = await ffprobeJson(path);
  if (!probe) {
    throw new StudioError("unreadable_media");
  }
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const duration = probe.format?.duration
    ? Number(probe.format.duration)
    : null;
  return {
    width:
      typeof video?.width === "number" &&
      Number.isSafeInteger(video.width) &&
      video.width > 0
        ? video.width
        : null,
    height:
      typeof video?.height === "number" &&
      Number.isSafeInteger(video.height) &&
      video.height > 0
        ? video.height
        : null,
    durationSeconds:
      duration !== null && Number.isFinite(duration) && duration > 0
        ? duration
        : null,
  };
}

export async function store(input: {
  organizationId: string;
  projectId: string | null;
  createdBy: string | null;
  mimeType: string;
  bytes: Buffer;
  label?: string | null;
  fileName?: string;
  /** Server-supplied DB boundary; storage and inspection stay outside it. */
  runDb?: <T>(work: () => Promise<T>) => Promise<T>;
}): Promise<InferSelectModel<typeof schemaStudioAsset> & { jobId?: string }> {
  const runDb = input.runDb ?? (async <T>(work: () => Promise<T>) => work());
  const accepted = acceptUpload({
    mimeType: input.mimeType,
    bytes: input.bytes.length,
    fileName: input.fileName,
  });
  const { mimeType } = accepted;
  assertDurableStorageConfigured();
  const assetId = randomUUID();

  const measure = async () => {
    if (accepted.kind === "audio") {
      const { audioDuration } = await import("@/lib/studio/audio-metadata");
      return {
        width: null,
        height: null,
        durationSeconds: await audioDuration(input.bytes, mimeType),
      };
    }
    const dimensions =
      accepted.kind === "image" ? readImageSize(input.bytes, mimeType) : null;
    if (dimensions) {
      return { ...dimensions, durationSeconds: null };
    }
    return withScratch(async (directory) => {
      const path = join(directory, `probe${accepted.ext}`);
      await writeFile(path, input.bytes);
      const measured = await inspect(path);
      if (accepted.kind === "video" && !(measured.width && measured.height)) {
        throw new StudioError("unreadable_media");
      }
      return measured;
    });
  };
  const { width, height, durationSeconds, status, jobId } = await measure()
    .then((details) => ({ ...details, status: "ready", jobId: undefined }))
    .catch(async (error: unknown) => {
      if (!(error instanceof StudioError)) {
        throw error;
      }
      const id = await runDb(() =>
        recordStudioFailure(input.organizationId, "studio_upload", error)
      );
      return {
        width: null,
        height: null,
        durationSeconds: null,
        status: "failed",
        jobId: id,
      };
    });

  const storagePath = await persistBytes({
    organizationId: input.organizationId,
    assetId,
    extension: accepted.ext,
    mimeType,
    bytes: input.bytes,
  });

  const row = await runDb(() =>
    insertUploadWithinQuota({
      id: assetId,
      organizationId: input.organizationId,
      projectId: input.projectId,
      kind: accepted.kind,
      source: "upload",
      storagePath: assertDurableStoragePath(storagePath),
      mimeType,
      bytes: input.bytes.length,
      width,
      height,
      durationSeconds: durationSeconds?.toFixed(3) ?? null,
      status,
      label:
        input.label ??
        (accepted.kind === "audio" ? input.fileName?.slice(0, 200) : null),
      createdBy: input.createdBy,
    })
  ).catch(async (error: unknown) => {
    // The bytes were stored before the row; a refused or failed insert must not leave them behind.
    await deleteStoredBytes(storagePath);
    throw error;
  });
  return jobId ? { ...row, jobId } : row;
}

export async function listAssets(
  organizationId: string,
  options: { projectId?: string | null; limit?: number } = {}
) {
  const where = options.projectId
    ? and(
        eq(schemaStudioAsset.organizationId, organizationId),
        eq(schemaStudioAsset.projectId, options.projectId)
      )
    : eq(schemaStudioAsset.organizationId, organizationId);
  return db
    .select()
    .from(schemaStudioAsset)
    .where(where)
    .orderBy(desc(schemaStudioAsset.createdAt))
    .limit(options.limit ?? 50);
}

export async function getAsset(organizationId: string, assetId: string) {
  const [row] = await db
    .select()
    .from(schemaStudioAsset)
    .where(
      and(
        eq(schemaStudioAsset.id, assetId),
        eq(schemaStudioAsset.organizationId, organizationId)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function getReadyAsset(organizationId: string, assetId: string) {
  const asset = await getAsset(organizationId, assetId);
  if (!asset) {
    throw new StudioError("asset_not_found");
  }
  if (asset.status !== "ready") {
    throw new StudioError("asset_not_ready");
  }
  return asset;
}

export async function readAssetBytes(organizationId: string, assetId: string) {
  const asset = await getReadyAsset(organizationId, assetId);
  const bytes = await readStoredBytes(asset.storagePath);
  return { asset, bytes };
}

/** Quota: a workspace cannot fill the disk by uploading, whatever it claims. */
export async function usage(
  organizationId: string
): Promise<{ assets: number; bytes: number }> {
  const rows = await db
    .select({ bytes: schemaStudioAsset.bytes })
    .from(schemaStudioAsset)
    .where(eq(schemaStudioAsset.organizationId, organizationId));
  return {
    assets: rows.length,
    bytes: rows.reduce((sum, row) => sum + (row.bytes ?? 0), 0),
  };
}

export const STUDIO_QUOTA_BYTES = Number(
  process.env.STUDIO_QUOTA_BYTES ?? 2_000_000_000
);

async function insertUploadWithinQuota(
  values: typeof schemaStudioAsset.$inferInsert
) {
  if (!Number.isSafeInteger(STUDIO_QUOTA_BYTES) || STUDIO_QUOTA_BYTES < 0) {
    throw new StudioError("invalid_storage_quota");
  }
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`studio-upload:${values.organizationId}`}))`
    );
    const [used] = await tx
      .select({ bytes: sum(schemaStudioAsset.bytes) })
      .from(schemaStudioAsset)
      .where(eq(schemaStudioAsset.organizationId, values.organizationId));
    if (Number(used.bytes ?? 0) + values.bytes > STUDIO_QUOTA_BYTES) {
      throw new StudioError("quota_exceeded");
    }
    const [row] = await tx.insert(schemaStudioAsset).values(values).returning();
    return row;
  });
}

export async function beginAudioUpload(
  organizationId: string,
  userId: string,
  file: { name: string; mimeType: string; bytes: number }
) {
  const accepted = acceptUpload({ ...file, fileName: file.name });
  if (accepted.kind !== "audio" || file.bytes <= AUDIO_PROXY_LIMIT) {
    throw new StudioError("invalid_direct_upload");
  }
  assertDurableStorageConfigured();
  const id = randomUUID();
  const pathname = studioBlobPathname(organizationId, id, accepted.ext);
  const validUntil = Date.now() + 10 * 60_000;
  const { generateClientTokenFromReadWriteToken } = await import(
    "@vercel/blob/client"
  );
  const clientToken = await generateClientTokenFromReadWriteToken({
    pathname,
    maximumSizeInBytes: file.bytes,
    allowedContentTypes: [accepted.mimeType],
    validUntil,
    addRandomSuffix: false,
    allowOverwrite: false,
  });
  // Count the full grant before returning it. The browser cannot pick a path or overwrite the object.
  await insertUploadWithinQuota({
    id,
    organizationId,
    createdBy: userId,
    kind: "audio",
    source: "upload",
    status: "processing",
    storagePath: assertDurableStoragePath(`blob:${pathname}`),
    mimeType: accepted.mimeType,
    bytes: file.bytes,
    label: file.name.slice(0, 200),
    operation: { directUploadUntil: validUntil },
  });
  return { id, pathname, mimeType: accepted.mimeType, clientToken };
}

/** Finalise a reserved upload or retry an old failed audio inspection, always from the stored path. */
export async function inspectUploadedAudio(organizationId: string, id: string) {
  const asset = await getAsset(organizationId, id);
  if (!asset) {
    throw new StudioError("asset_not_found");
  }
  if (asset.kind !== "audio" || asset.source !== "upload") {
    throw new StudioError("not_audio_upload");
  }
  if (asset.status === "ready") {
    return asset;
  }
  const mimeType = studioAudioType(asset.mimeType, asset.storagePath);
  if (!mimeType) {
    throw new StudioError("unsupported_type");
  }
  const target = and(
    eq(schemaStudioAsset.organizationId, organizationId),
    eq(schemaStudioAsset.id, id),
    eq(schemaStudioAsset.status, asset.status)
  );
  let duration: number;
  try {
    acceptUpload({ mimeType, bytes: asset.bytes });
    const bytes = await readStoredBytes(asset.storagePath, asset.bytes);
    if (bytes.length !== asset.bytes) {
      throw new StudioError("upload_size_mismatch");
    }
    const { audioDuration } = await import("@/lib/studio/audio-metadata");
    duration = await audioDuration(bytes, mimeType);
  } catch (error) {
    if (!(error instanceof StudioError)) {
      throw error;
    }
    if (asset.status !== "failed" && error.code !== "asset_bytes_missing") {
      await db
        .update(schemaStudioAsset)
        .set({ status: "failed", updatedAt: new Date() })
        .where(target);
    }
    throw error;
  }
  const [updated] = await db
    .update(schemaStudioAsset)
    .set({
      mimeType,
      status: "ready",
      durationSeconds: duration.toFixed(3),
      updatedAt: new Date(),
    })
    .where(target)
    .returning();
  return updated ?? (await getReadyAsset(organizationId, id));
}

export async function assertQuota(organizationId: string, incoming: number) {
  const used = await usage(organizationId);
  if (used.bytes + incoming > STUDIO_QUOTA_BYTES) {
    throw new StudioError(
      "quota_exceeded",
      `${used.bytes}/${STUDIO_QUOTA_BYTES}`
    );
  }
}

async function ffmpeg(args: string[]): Promise<void> {
  try {
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120_000,
    });
  } catch (error) {
    const code = processFailure(error, "ffmpeg_failed");
    if (code === "engine_missing") {
      throw new StudioError(
        "engine_missing",
        "ffmpeg is not installed on this runtime"
      );
    }
    throw new StudioError(code);
  }
}

export type ImageOperation =
  | { op: "resize"; width: number; height: number }
  | { op: "crop"; width: number; height: number; x: number; y: number }
  | { op: "text"; text: string; size?: number; color?: string; y?: number }
  | {
      op: "logo";
      logoAssetId: string;
      scale?: number;
      corner?: "tl" | "tr" | "bl" | "br";
    };

/**
 * A deterministic image edit, done with ffmpeg.
 *
 * Text is drawn through libfreetype with an explicit font file when one is configured, because the
 * default filter cannot shape Arabic. When no font is available the operation is refused rather than
 * drawing something broken and calling it done.
 */
async function editImageImpl(input: {
  organizationId: string;
  assetId: string;
  operation: ImageOperation;
  projectId?: string | null;
  createdBy?: string | null;
}): Promise<InferSelectModel<typeof schemaStudioAsset>> {
  const source = await getAsset(input.organizationId, input.assetId);
  if (!source) {
    throw new StudioError("asset_not_found");
  }
  if (source.kind !== "image") {
    throw new StudioError("not_an_image");
  }

  const op = input.operation;
  const logo =
    op.op === "logo"
      ? await getAsset(input.organizationId, op.logoAssetId)
      : null;
  if (op.op === "logo" && !logo) {
    throw new StudioError("logo_not_found");
  }
  assertDurableStorageConfigured();

  const outId = randomUUID();
  const produced = await withScratch(async (directory) => {
    const sourcePath = await materialize(
      source.storagePath,
      directory,
      "source"
    );
    const outPath = join(directory, `${outId}.png`);
    let args: string[];

    if (op.op === "resize") {
      if (
        op.width < 16 ||
        op.width > 4096 ||
        op.height < 16 ||
        op.height > 4096
      ) {
        throw new StudioError("invalid_dimensions");
      }
      args = [
        "-i",
        sourcePath,
        "-vf",
        `scale=${op.width}:${op.height}:flags=lanczos`,
        outPath,
      ];
    } else if (op.op === "crop") {
      if (op.width < 16 || op.height < 16 || op.x < 0 || op.y < 0) {
        throw new StudioError("invalid_dimensions");
      }
      args = [
        "-i",
        sourcePath,
        "-vf",
        `crop=${op.width}:${op.height}:${op.x}:${op.y}`,
        outPath,
      ];
    } else if (op.op === "text") {
      const font = process.env.STUDIO_FONT_FILE;
      if (!font) {
        throw new StudioError("font_not_configured");
      }
      const text = op.text.replace(/[\\:'%]/g, " ").slice(0, 120);
      if (!text.trim()) {
        throw new StudioError("empty_text");
      }
      const size = Math.min(Math.max(op.size ?? 48, 12), 200);
      const color = (op.color ?? "white").replace(/[^#a-zA-Z0-9]/g, "");
      const y = Math.min(Math.max(op.y ?? 40, 0), 4000);
      args = [
        "-i",
        sourcePath,
        "-vf",
        `drawtext=fontfile=${font}:text='${text}':fontsize=${size}:fontcolor=${color}:x=(w-text_w)/2:y=${y}`,
        outPath,
      ];
    } else {
      const logoPath = await materialize(
        (logo as NonNullable<typeof logo>).storagePath,
        directory,
        "logo"
      );
      const scale = Math.min(Math.max(op.scale ?? 0.2, 0.05), 0.9);
      const corner = op.corner ?? "br";
      const position =
        corner === "tl"
          ? "20:20"
          : corner === "tr"
            ? "W-w-20:20"
            : corner === "bl"
              ? "20:H-h-20"
              : "W-w-20:H-h-20";
      args = [
        "-i",
        sourcePath,
        "-i",
        logoPath,
        "-filter_complex",
        `[1:v]scale=iw*${scale}:-1[logo];[0:v][logo]overlay=${position}`,
        "-frames:v",
        "1",
        outPath,
      ];
    }

    await ffmpeg(args);
    const details = await inspect(outPath);
    const stored = await persistFile({
      organizationId: input.organizationId,
      assetId: outId,
      extension: ".png",
      mimeType: "image/png",
      path: outPath,
    });
    return { details, ...stored };
  });

  const [row] = await db
    .insert(schemaStudioAsset)
    .values({
      id: outId,
      organizationId: input.organizationId,
      projectId: input.projectId ?? source.projectId,
      kind: "image",
      source: "derived",
      storagePath: assertDurableStoragePath(produced.storagePath),
      mimeType: "image/png",
      bytes: produced.bytes,
      width: produced.details.width,
      height: produced.details.height,
      status: "ready",
      operation: op as unknown as Record<string, unknown>,
      parentAssetId: source.id,
      label: `edit:${op.op}`,
      createdBy: input.createdBy ?? null,
    })
    .returning();
  return row;
}

export const ASPECTS = {
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "16:9": { width: 1920, height: 1080 },
} as const;

export type Aspect = keyof typeof ASPECTS;

/**
 * Render scenes into one MP4 with ffmpeg.
 *
 * Each scene is a still or a video with a duration; the result is scaled and padded to the requested
 * aspect so nothing is cropped away, joined with hard cuts, then muxed with an optional audio track.
 * The probe afterwards is the evidence: if ffprobe cannot read the output, the render failed.
 */
async function renderVideoImpl(input: {
  organizationId: string;
  projectId?: string | null;
  createdBy?: string | null;
  aspect: Aspect;
  scenes: Array<{
    assetId: string;
    seconds: number;
    title?: string | null;
    transition?: "cut" | "fade";
  }>;
  audioAssetId?: string | null;
  label?: string | null;
}): Promise<InferSelectModel<typeof schemaStudioAsset>> {
  if (input.scenes.length === 0) {
    throw new StudioError("no_scenes");
  }
  if (input.scenes.length > 12) {
    throw new StudioError("too_many_scenes");
  }
  const target = ASPECTS[input.aspect];
  if (!target) {
    throw new StudioError("invalid_aspect");
  }

  const sources: Array<{
    asset: InferSelectModel<typeof schemaStudioAsset>;
    seconds: number;
    title: string | null;
    transition: "cut" | "fade";
  }> = [];
  for (const scene of input.scenes) {
    if (
      !Number.isFinite(scene.seconds) ||
      scene.seconds < 0.5 ||
      scene.seconds > 30
    ) {
      throw new StudioError("invalid_scene_seconds");
    }
    const asset = await getReadyAsset(input.organizationId, scene.assetId);
    if (asset.kind !== "image" && asset.kind !== "video") {
      throw new StudioError("not_visual_media");
    }
    sources.push({
      asset,
      seconds: scene.seconds,
      title: scene.title ?? null,
      transition: scene.transition ?? "cut",
    });
  }

  const audio = input.audioAssetId
    ? await getAsset(input.organizationId, input.audioAssetId)
    : null;
  if (input.audioAssetId && !audio) {
    throw new StudioError("audio_not_found");
  }
  if (audio && audio.kind !== "audio") {
    throw new StudioError("not_audio");
  }
  if (audio && audio.status !== "ready") {
    throw new StudioError("asset_not_ready");
  }

  assertDurableStorageConfigured();
  const outId = randomUUID();
  const produced = await withScratch(async (directory) => {
    const outPath = join(directory, `${outId}.mp4`);

    const args: string[] = [];
    for (const [index, source] of sources.entries()) {
      const local = await materialize(
        source.asset.storagePath,
        directory,
        `scene-${index}`
      );
      if (source.asset.kind === "image") {
        args.push("-loop", "1", "-t", String(source.seconds), "-i", local);
      } else {
        args.push("-t", String(Math.min(source.seconds, 30)), "-i", local);
      }
    }
    if (audio) {
      args.push("-i", await materialize(audio.storagePath, directory, "audio"));
    }

    const font = process.env.STUDIO_FONT_FILE;
    const filters = sources
      .map((scene, index) => {
        const chain = [
          `scale=${target.width}:${target.height}:force_original_aspect_ratio=decrease`,
          `pad=${target.width}:${target.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
          "fps=30",
          "setsar=1",
        ];
        // A title is drawn only when a font capable of the script is configured; otherwise the scene is
        // rendered without it rather than with broken glyphs.
        const title = scene.title
          ?.replace(/[\\:'%]/g, " ")
          .slice(0, 80)
          .trim();
        if (title && font) {
          chain.push(
            `drawtext=fontfile=${font}:text='${title}':fontsize=${Math.round(target.width / 22)}:fontcolor=white:box=1:boxcolor=black@0.45:boxborderw=18:x=(w-text_w)/2:y=h-text_h-80`
          );
        }
        // A fade is a real transition on the scene's own timeline; the cut stays the default.
        if (scene.transition === "fade") {
          const out = Math.max(scene.seconds - 0.35, 0.1).toFixed(2);
          chain.push("fade=t=in:st=0:d=0.35", `fade=t=out:st=${out}:d=0.35`);
        }
        return `[${index}:v]${chain.join(",")}[s${index}]`;
      })
      .join(";");
    const concat = `${sources.map((_, index) => `[s${index}]`).join("")}concat=n=${sources.length}:v=1:a=0[vout]`;

    // The scenes decide how long the film is. A shorter music track simply ends; it must not cut the
    // picture, which is what `-shortest` would do.
    const totalSeconds = sources.reduce((sum, scene) => sum + scene.seconds, 0);
    args.push("-filter_complex", `${filters};${concat}`, "-map", "[vout]");
    if (audio) {
      args.push("-map", `${sources.length}:a`, "-t", String(totalSeconds));
    }
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outPath
    );

    await ffmpeg(args);
    const details = await inspect(outPath);
    if (!details.width || !details.height || !details.durationSeconds) {
      throw new StudioError("render_unreadable");
    }
    const stored = await persistFile({
      organizationId: input.organizationId,
      assetId: outId,
      extension: ".mp4",
      mimeType: "video/mp4",
      path: outPath,
    });
    return {
      details: {
        width: details.width,
        height: details.height,
        durationSeconds: details.durationSeconds,
      },
      ...stored,
    };
  });
  const { details, bytes } = produced;

  const [row] = await db
    .insert(schemaStudioAsset)
    .values({
      id: outId,
      organizationId: input.organizationId,
      projectId: input.projectId ?? null,
      kind: "video",
      source: "derived",
      storagePath: assertDurableStoragePath(produced.storagePath),
      mimeType: "video/mp4",
      bytes,
      width: details.width,
      height: details.height,
      durationSeconds: String(details.durationSeconds.toFixed(3)),
      status: "ready",
      operation: {
        aspect: input.aspect,
        scenes: input.scenes,
        audioAssetId: input.audioAssetId ?? null,
        renderer: "ffmpeg/libx264",
      },
      label: input.label ?? `render:${input.aspect}`,
      createdBy: input.createdBy ?? null,
    })
    .returning();
  return row;
}

/** Audio work that needs no provider: trim, gain, and mixing a voiceover over music. */
async function editAudioImpl(input: {
  organizationId: string;
  assetId: string;
  /** The project the work belongs to. Takes precedence over the source asset's project. */
  projectId?: string | null;
  op?: "trim" | "gain" | "mix";
  start?: number;
  seconds?: number;
  gainDb?: number;
  voiceoverAssetId?: string | null;
  pressing?: boolean;
  createdBy?: string | null;
}): Promise<InferSelectModel<typeof schemaStudioAsset>> {
  const source = await getAsset(input.organizationId, input.assetId);
  if (!source) {
    throw new StudioError("asset_not_found");
  }
  if (source.kind !== "audio") {
    throw new StudioError("not_audio");
  }
  if (source.status !== "ready") {
    throw new StudioError("asset_not_ready");
  }

  const op = input.op ?? "trim";
  if (
    op !== "mix" &&
    input.start !== undefined &&
    source.durationSeconds !== null &&
    input.start >= Number(source.durationSeconds)
  ) {
    throw new StudioError("trim_past_end");
  }
  const voice =
    op === "mix" && input.voiceoverAssetId
      ? await getAsset(input.organizationId, input.voiceoverAssetId)
      : null;
  if (op === "mix") {
    if (!voice) {
      throw new StudioError("voiceover_not_found");
    }
    if (voice.kind !== "audio") {
      throw new StudioError("not_audio");
    }
    if (voice.status !== "ready") {
      throw new StudioError("asset_not_ready");
    }
  }
  assertDurableStorageConfigured();

  const outId = randomUUID();
  const produced = await withScratch(async (directory) => {
    const outPath = join(directory, `${outId}.m4a`);
    const args = [
      "-i",
      await materialize(source.storagePath, directory, "source"),
    ];

    if (op === "mix" && voice) {
      const musicDb = Math.min(Math.max(input.gainDb ?? -6, -40), 12);
      // Music sits under the voice by default; the voice is never attenuated.
      args.push(
        "-i",
        await materialize(voice.storagePath, directory, "voice"),
        "-filter_complex",
        `[0:a]volume=${musicDb}dB[music];[1:a]volume=0dB[voice];[music][voice]amix=inputs=2:duration=longest:dropout_transition=0,alimiter=limit=0.95[out]`,
        "-map",
        "[out]"
      );
    } else if (op === "gain") {
      if (input.start !== undefined) {
        args.push("-ss", String(Math.max(input.start, 0)));
      }
      if (input.seconds !== undefined) {
        args.push("-t", String(Math.min(Math.max(input.seconds, 0.5), 300)));
      }
      const gain = Math.min(Math.max(input.gainDb ?? 0, -30), 20);
      args.push("-af", `volume=${gain}dB`);
    } else {
      if (input.start !== undefined) {
        args.push("-ss", String(Math.max(input.start, 0)));
      }
      if (input.seconds !== undefined) {
        args.push("-t", String(Math.min(Math.max(input.seconds, 0.5), 300)));
      }
      args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
    }
    args.push("-c:a", "aac", "-b:a", "128k", outPath);

    await ffmpeg(args);
    const output = await readFile(outPath);
    const { audioDuration } = await import("@/lib/studio/audio-metadata");
    const duration = await audioDuration(output, "audio/mp4");
    const storagePath = await persistBytes({
      organizationId: input.organizationId,
      assetId: outId,
      extension: ".m4a",
      mimeType: "audio/mp4",
      bytes: output,
    });
    return { duration, storagePath, bytes: output.length };
  });
  const { duration, bytes } = produced;

  const [row] = await db
    .insert(schemaStudioAsset)
    .values({
      id: outId,
      organizationId: input.organizationId,
      projectId: input.projectId ?? source.projectId,
      kind: "audio",
      source: "derived",
      storagePath: assertDurableStoragePath(produced.storagePath),
      mimeType: "audio/mp4",
      bytes,
      durationSeconds: duration.toFixed(3),
      status: "ready",
      operation: {
        op: op === "trim" ? "trim_normalise" : op,
        start: input.start ?? null,
        seconds: input.seconds ?? null,
        gainDb: input.gainDb ?? null,
        voiceoverAssetId: input.voiceoverAssetId ?? null,
      },
      parentAssetId: source.id,
      label: `edit:audio:${op}`,
      createdBy: input.createdBy ?? null,
    })
    .returning();
  return row;
}

/** Remove an asset the customer owns; the bytes go with it. */
export const editImage = (input: Parameters<typeof editImageImpl>[0]) =>
  withStudioJob(input.organizationId, "studio_edit", () =>
    editImageImpl(input)
  );

export const renderVideo = (input: Parameters<typeof renderVideoImpl>[0]) =>
  withStudioJob(input.organizationId, "studio_render", () =>
    renderVideoImpl(input)
  );

export const editAudio = (input: Parameters<typeof editAudioImpl>[0]) =>
  withStudioJob(input.organizationId, "studio_edit", () =>
    editAudioImpl(input)
  );

export async function deleteAsset(organizationId: string, assetId: string) {
  const asset = await getAsset(organizationId, assetId);
  if (!asset) {
    throw new StudioError("asset_not_found");
  }
  const op = asset.operation;
  if (
    op &&
    typeof op === "object" &&
    "directUploadUntil" in op &&
    typeof op.directUploadUntil === "number" &&
    Date.now() <= op.directUploadUntil
  ) {
    throw new StudioError("upload_grant_active");
  }
  await deleteStoredBytes(asset.storagePath);
  await db
    .delete(schemaStudioAsset)
    .where(
      and(
        eq(schemaStudioAsset.id, assetId),
        eq(schemaStudioAsset.organizationId, organizationId)
      )
    );
}
