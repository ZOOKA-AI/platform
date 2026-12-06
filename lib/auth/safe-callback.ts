import { SITE_URL } from "@/lib/brand";

/** A same-origin path to return to after sign-in, or null. Rejects //host and /\\host forms. */
export function safeCallbackPath(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048)
    return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\"))
    return null;
  // URL parsing strips tabs and newlines, so "/\t/evil.com" would become "//evil.com".
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const resolved = new URL(value, SITE_URL);
  if (resolved.origin !== SITE_URL) return null;
  if (
    value === "/login" ||
    value.startsWith("/login?") ||
    value === "/register"
  )
    return null;
  return value;
}
