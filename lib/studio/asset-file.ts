import type { studioAsset } from "@/lib/db/schema";
import {
  isBlobStoragePath,
  openPrivateStudioBlob,
  readStoredBytes,
} from "@/lib/studio/storage";

type FileAsset = Pick<
  typeof studioAsset.$inferSelect,
  "id" | "storagePath" | "bytes" | "kind" | "mimeType" | "label"
>;

function byteRange(header: string | null, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header ?? "");
  // Malformed, unsupported and multipart ranges can be served as a normal full GET.
  if (!match || (!match[1] && !match[2])) {
    return null;
  }
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end ? "unsatisfiable" : { start, end };
}

export async function studioFileResponse(
  asset: FileAsset,
  request: Request
): Promise<Response> {
  const local = isBlobStoragePath(asset.storagePath)
    ? null
    : await readStoredBytes(asset.storagePath);
  const size = local?.length ?? asset.bytes;
  const range = byteRange(
    request.headers.has("if-range") ? null : request.headers.get("range"),
    size
  );
  const headers = new Headers({
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "content-type": asset.mimeType,
    "x-content-type-options": "nosniff",
  });
  if (range === "unsatisfiable") {
    headers.set("content-range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  if (new URL(request.url).searchParams.get("download") === "1") {
    const extension = asset.storagePath.match(/\.(\w+)$/)?.[1] ?? "bin";
    const fallback = `${asset.kind}-${asset.id.slice(0, 8)}.${extension}`;
    const label = asset.label?.replace(/[/\\]/g, "_");
    const name = label
      ? label.toLowerCase().endsWith(`.${extension}`)
        ? label
        : `${label}.${extension}`
      : fallback;
    const encoded = encodeURIComponent(name).replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16)}`
    );
    headers.set(
      "content-disposition",
      `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
    );
  }
  if (local) {
    const bytes = range ? local.subarray(range.start, range.end + 1) : local;
    if (range) {
      headers.set("content-range", `bytes ${range.start}-${range.end}/${size}`);
    }
    headers.set("content-length", String(bytes.length));
    return new Response(new Uint8Array(bytes), {
      status: range ? 206 : 200,
      headers,
    });
  }
  const blob = await openPrivateStudioBlob(asset.storagePath, {
    range: range ? `bytes=${range.start}-${range.end}` : undefined,
    signal: request.signal,
  });
  // The SDK normalises successful GETs to statusCode 200, including partial responses.
  const contentRange = blob.headers.get("content-range");
  if (contentRange) {
    headers.set("content-range", contentRange);
  }
  const length = blob.headers.get("content-length");
  if (length !== null) {
    headers.set("content-length", length);
  }
  return new Response(blob.stream, {
    status: contentRange ? 206 : 200,
    headers,
  });
}
