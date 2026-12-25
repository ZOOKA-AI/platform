import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { db } from "@/lib/db/queries";
import { studioAsset as schemaStudioAsset } from "@/lib/db/schema";
import { processFailure, withStudioJob } from "@/lib/studio/job-diagnostics";
import { localMediaReadiness } from "@/lib/studio/local-engines";
import { inspect, StudioError } from "@/lib/studio/media";
import {
  assertDurableStorageConfigured,
  assertDurableStoragePath,
  persistFile,
  readStoredBytes,
  withScratch,
} from "@/lib/studio/storage";

const run = promisify(execFile);

/**
 * Arabic speech, on the customer's own machine.
 *
 * The engine is Piper: a neural text-to-speech runtime that runs on the CPU and needs no API key,
 * no account and no per-character billing. The voice is a separate file, because the voice is what
 * carries the licence: `ar_JO-kareem-medium` from the rhasspy/piper-voices collection is the Jordanian
 * Arabic voice used here, and its model card must be checked before commercial distribution. We never
 * ship a voice inside the repository; an operator points `STUDIO_PIPER_VOICE` at the .onnx file.
 *
 * What this does not do: it does not clone a voice, and it is not a match for a paid studio voice. It
 * produces intelligible Modern Standard Arabic at 22.05 kHz, which is enough for a narration track and
 * is stated as such rather than sold as something more.
 */

export type TtsStatus =
  | {
      ready: true;
      engine: "piper";
      voice: string;
      license: string;
      detail: string;
    }
  | { ready: false; engine: "piper"; blocked: string; detail: string };

export function voicePath(): string | null {
  const path = process.env.STUDIO_PIPER_VOICE?.trim();
  return path ? path : null;
}

async function piperInstalled(): Promise<{ ok: boolean; detail: string }> {
  const python = process.env.STUDIO_PYTHON ?? "python3";
  try {
    await run(python, ["-m", "piper", "--help"], {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    });
    return { ok: true, detail: "Piper runtime responds to --help" };
  } catch {
    return {
      ok: false,
      detail: "the Piper runtime probe failed; check the Python installation",
    };
  }
}

export async function ttsStatus(): Promise<TtsStatus> {
  const media = await localMediaReadiness();
  if (!media.ready) {
    return {
      ready: false,
      engine: "piper",
      blocked: "engine_missing",
      detail: media.detail ?? "media engine probe failed",
    };
  }
  const engine = await piperInstalled();
  if (!engine.ok) {
    return {
      ready: false,
      engine: "piper",
      blocked: "engine_missing",
      detail: engine.detail,
    };
  }
  const path = voicePath();
  if (!path) {
    return {
      ready: false,
      engine: "piper",
      blocked: "voice_not_configured",
      detail: "set STUDIO_PIPER_VOICE to an .onnx Arabic voice file",
    };
  }
  try {
    await access(path);
    await access(`${path}.json`);
  } catch {
    return {
      ready: false,
      engine: "piper",
      blocked: "voice_file_missing",
      detail: "the voice .onnx and its .onnx.json must both exist",
    };
  }
  return {
    ready: true,
    engine: "piper",
    voice: path.split("/").pop() ?? path,
    license:
      "engine and voice licences unverified; verify the installed runtime version and voice model card before commercial use",
    detail: "offline neural TTS, CPU only",
  };
}

/** Arabic text, cleaned of the characters that would be spoken as punctuation noise. */
export function normaliseScript(text: string): string {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "") // diacritics and the tatweel
    .replace(/[*_#`>[\]{}<>|\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}

/**
 * Synthesises a narration track and stores it as a real audio asset.
 *
 * The WAV that Piper writes is converted to AAC in an MP4 container with ffmpeg so it can be muxed into
 * a video without a second pass, and the duration is measured from the file rather than assumed from
 * the character count.
 */
async function synthesizeArabicImpl(input: {
  organizationId: string;
  text: string;
  createdBy?: string | null;
  projectId?: string | null;
  label?: string | null;
}) {
  const status = await ttsStatus();
  if (!status.ready) {
    throw new StudioError(status.blocked, status.detail);
  }

  const script = normaliseScript(input.text);
  if (script.length < 2) {
    throw new StudioError("empty_script");
  }
  // Arabic must actually be present: synthesising Latin text with an Arabic voice produces nonsense.
  if (!/[\u0621-\u064A]/.test(script)) {
    throw new StudioError("not_arabic");
  }

  assertDurableStorageConfigured();

  const id = randomUUID();
  const produced = await withScratch(async (directory) => {
    const wavPath = join(directory, `${id}.wav`);
    const m4aPath = join(directory, `${id}.m4a`);
    const python = process.env.STUDIO_PYTHON ?? "python3";

    try {
      // Piper reads the script from stdin so a long sentence never lands in a shell argument.
      const child = run(
        python,
        [
          "-m",
          "piper",
          "--model",
          status.voice === voicePath() ? status.voice : String(voicePath()),
          "--output_file",
          wavPath,
        ],
        {
          timeout: Number(process.env.STUDIO_TTS_TIMEOUT_MS ?? 180_000),
          maxBuffer: 8 * 1024 * 1024,
        }
      );
      child.child.stdin?.end(script);
      await child;
    } catch (error) {
      throw new StudioError(processFailure(error, "tts_failed"));
    }

    try {
      await run("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        wavPath,
        "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        m4aPath,
      ]);
    } catch (error) {
      throw new StudioError(processFailure(error, "encode_failed"));
    } finally {
      await unlink(wavPath).catch(() => undefined);
    }

    const details = await inspect(m4aPath);
    const stored = await persistFile({
      organizationId: input.organizationId,
      assetId: id,
      extension: ".m4a",
      mimeType: "audio/mp4",
      path: m4aPath,
    });
    return { details, ...stored };
  });
  const { details, bytes } = produced;
  const [row] = await db
    .insert(schemaStudioAsset)
    .values({
      id,
      organizationId: input.organizationId,
      projectId: input.projectId ?? null,
      kind: "audio",
      source: "derived",
      storagePath: assertDurableStoragePath(produced.storagePath),
      mimeType: "audio/mp4",
      bytes,
      durationSeconds:
        details.durationSeconds === null
          ? null
          : String(details.durationSeconds.toFixed(3)),
      status: "ready",
      operation: {
        op: "tts_arabic",
        engine: "piper",
        engineLicense: "unverified",
        voiceLicense: "unverified",
        voice: status.voice.split("/").pop(),
        characters: script.length,
      },
      label: input.label ?? "tts:narration",
      createdBy: input.createdBy ?? null,
    })
    .returning();
  return row;
}

export const synthesizeArabic = (
  input: Parameters<typeof synthesizeArabicImpl>[0]
) =>
  withStudioJob(input.organizationId, "studio_tts", () =>
    synthesizeArabicImpl(input)
  );

/** Reads back the stored audio, used by the acceptance run to prove the bytes are speech. */
export async function readAudio(storagePath: string): Promise<Buffer> {
  return readStoredBytes(storagePath);
}
