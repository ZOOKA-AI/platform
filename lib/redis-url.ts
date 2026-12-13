/**
 * The Redis connection string, whichever name the provider used.
 *
 * The Upstash for Redis integration in the Vercel Marketplace sets KV_URL (and, on newer
 * installs, REDIS_URL too). Reading both means installing it and redeploying is enough:
 * stream resume and rate limits switch on with no code or settings change.
 */
export function redisUrl(env: Record<string, string | undefined> = process.env): string | null {
  return env.REDIS_URL?.trim() || env.KV_URL?.trim() || null;
}
