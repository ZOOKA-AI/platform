import { isAsciiControl } from "../text/ascii-controls";

/** A same-origin navigation path; callers apply destination-specific restrictions. */
export function safeSameOriginPath(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    return null;
  }
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return null;
  }
  // URL parsing strips tabs and newlines, so "/\t/evil.com" would become "//evil.com".
  if ([...value].some(isAsciiControl)) {
    return null;
  }
  const resolved = new URL(value, "https://zooka-ai.com");
  if (resolved.origin !== "https://zooka-ai.com") {
    return null;
  }
  return value;
}

/** A same-origin path to return to after sign-in, excluding authentication loops. */
export function safeCallbackPath(
  value: string | null | undefined
): string | null {
  const path = safeSameOriginPath(value);
  if (!path) {
    return null;
  }
  if (path === "/login" || path.startsWith("/login?") || path === "/register") {
    return null;
  }
  return path;
}
