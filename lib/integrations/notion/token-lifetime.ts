/** Unknown lifetime is distinct from malformed stored expiry metadata. */
export function notionExpiryRequiresRefresh(
  expiresAt: unknown,
  now = Date.now()
): boolean {
  if (expiresAt == null) {
    return false;
  }
  if (typeof expiresAt !== "string") {
    return true;
  }
  const expiry = Date.parse(expiresAt);
  return !Number.isFinite(expiry) || !Number.isFinite(now) || expiry <= now;
}
