const FILES_PREFIX = "/api/files/";

/**
 * One path segment, as Next hands it to the route.
 *
 * `@vercel/blob` returns a URL-encoded pathname, so a real Arabic export arrives here as
 * `%D8%AE%D8%B7%D8%A9` and not as `خطة`. The segment is therefore checked twice: as it arrives, and
 * again after decoding, because `%2E%2E` is `..` and `%2F` is a separator. Accepting the encoded
 * form is what makes an Arabic download work; decoding it before the check is what keeps another
 * workspace out of reach.
 */
function isSafeSegment(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") {
    return false;
  }
  if (/[\\/%]/.test(segment.replace(/%[0-9A-Fa-f]{2}/g, ""))) {
    return false;
  }

  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // A stray `%` is not an encoding, it is a malformed segment.
    return false;
  }
  return (
    decoded !== "" &&
    decoded !== "." &&
    decoded !== ".." &&
    !/[\\/\0]/.test(decoded)
  );
}

export function isWorkspaceBlobPath(pathname: string, organizationId: string) {
  const segments = pathname.split("/");
  return (
    segments.length >= 2 &&
    segments[0] === organizationId &&
    segments.every(isSafeSegment)
  );
}

export function blobPathToUrl(pathname: string) {
  return FILES_PREFIX + pathname.split("/").map(encodeURIComponent).join("/");
}

/**
 * The same file link, pinned to the app's own origin.
 *
 * A tool result is text the model may quote back to the person, and a bare
 * `/api/files/...` invited it to invent a host: production 2026-12-03 showed
 * `https://platform.zoka.ai/api/files/...` in a reply, so a customer clicking the
 * link left zooka-ai.com with the file path. Tools now hand the model an absolute
 * URL built here, from the request's own origin, never from model text.
 */
export function absoluteFileUrl(url: string, origin: string | null) {
  if (!url.startsWith(FILES_PREFIX)) {
    return url;
  }
  if (!origin) {
    return url;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return url;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return url;
  }
  return `${parsed.origin}${url}`;
}

export function blobUrlToPath(input: string) {
  // Tool results now carry absolute links (absoluteFileUrl). The path is what identifies the
  // file; the workspace check in the callers still decides whether it may be read.
  let url = input;
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.search || parsed.hash) {
        return null;
      }
      url = parsed.pathname;
    } catch {
      return null;
    }
  }
  if (!url.startsWith(FILES_PREFIX)) {
    return null;
  }
  try {
    const segments = url
      .slice(FILES_PREFIX.length)
      .split("/")
      .map(decodeURIComponent);
    if (segments.some((segment) => segment.includes("/"))) {
      throw new Error("Invalid blob path");
    }
    return segments.join("/");
  } catch {
    throw new Error("Invalid blob path");
  }
}
