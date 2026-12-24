import { get } from "@vercel/blob";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { isWorkspaceBlobPath } from "@/lib/blob-path";

/**
 * Content type by extension. A private blob can come back without one, and
 * `headers.set` with undefined throws, which surfaced to the browser as a failed
 * navigation instead of a download. The extension is the reliable fallback.
 */
const CONTENT_TYPES: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  txt: "text/plain; charset=utf-8",
};

function contentTypeFor(pathname: string, fromBlob?: string) {
  if (fromBlob && fromBlob.trim() !== "") {
    return fromBlob;
  }
  const extension = pathname.split(".").pop()?.toLowerCase() ?? "";
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

/**
 * `filename` for ASCII, `filename*` (RFC 5987) for the Arabic names the export
 * engine produces, so the saved file keeps its real name.
 */
function dispositionFor(pathname: string) {
  const last = pathname.split("/").pop() ?? "file";
  // The blob pathname is URL-encoded, so the Arabic name is decoded for the saved file.
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    name = last;
  }
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ pathname: string[] }> }
) {
  const context = await getWorkspaceContext();
  if (!context) {
    return new Response(null, { status: 401 });
  }

  const { pathname: segments } = await params;
  const pathname = segments.join("/");
  if (
    segments.some((segment) => segment.includes("/")) ||
    !isWorkspaceBlobPath(pathname, context.organizationId)
  ) {
    return new Response(null, { status: 404 });
  }

  const result = await get(pathname, {
    access: "private",
    ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
  });
  if (!result) {
    return new Response(null, { status: 404 });
  }

  const headers = new Headers({
    "Cache-Control": "private, no-cache",
    ETag: result.blob.etag,
    "X-Content-Type-Options": "nosniff",
  });
  if (result.statusCode === 304) {
    return new Response(null, { status: 304, headers });
  }
  headers.set(
    "Content-Type",
    contentTypeFor(pathname, result.blob.contentType)
  );
  headers.set("Content-Disposition", dispositionFor(pathname));
  if (typeof result.blob.size === "number" && result.blob.size > 0) {
    headers.set("Content-Length", String(result.blob.size));
  }
  return new Response(result.stream, { status: 200, headers });
}
