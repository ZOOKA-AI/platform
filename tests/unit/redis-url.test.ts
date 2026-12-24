import { describe, expect, test } from "vitest";

import { envReadiness, missingRequiredEnv } from "@/lib/ops/env-readiness";
import { redisUrl } from "@/lib/redis-url";

describe("Redis provider aliases", () => {
  const primary = "redis://primary.invalid:6379";
  const fallback = "rediss://fallback.invalid:6380";

  test("keeps the primary URL and never writes to the environment", () => {
    const env = Object.freeze({ REDIS_URL: primary, KV_URL: fallback });
    expect(redisUrl(env)).toBe(primary);
    expect(env).toEqual({ REDIS_URL: primary, KV_URL: fallback });
  });

  test("uses KV_URL when REDIS_URL is missing or empty", () => {
    expect(redisUrl({ KV_URL: fallback })).toBe(fallback);
    expect(redisUrl({ REDIS_URL: "", KV_URL: fallback })).toBe(fallback);
  });

  test("leaves Redis off for empty or non-Redis settings", () => {
    expect(redisUrl({})).toBeNull();
    expect(redisUrl({ REDIS_URL: "   " })).toBeNull();
    expect(redisUrl({ KV_URL: "https://rest.invalid" })).toBeNull();
    expect(redisUrl({ KV_URL: "rediss://" })).toBeNull();
    expect(redisUrl({ REDIS_URL: "bad", KV_URL: fallback })).toBeNull();
  });

  test("reports a single optional flag without disclosing connection data", () => {
    const env = { KV_URL: fallback };
    const status = envReadiness(env);
    const redis = status.filter((item) => item.name === "REDIS_URL");
    expect(redis).toHaveLength(1);
    expect(redis[0]).toMatchObject({ level: "optional", present: true });
    expect(JSON.stringify(status)).not.toContain(fallback);
    expect(missingRequiredEnv(env)).toEqual(missingRequiredEnv({}));
  });
});
