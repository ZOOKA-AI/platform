import "server-only";

/**
 * Match resumable-stream's native precedence for both read and write paths.
 * An invalid, nonempty primary URL must not redirect traffic to another store.
 */
export function redisUrl(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
  const url = (env.REDIS_URL || env.KV_URL)?.trim();
  if (!url || !URL.canParse(url)) {
    return null;
  }
  const { hostname, protocol } = new URL(url);
  if (!hostname || (protocol !== "redis:" && protocol !== "rediss:")) {
    return null;
  }
  return url;
}
