import { describe, expect, test } from "vitest";

import { envReadiness } from "@/lib/ops/env-readiness";
import { redisUrl } from "@/lib/redis-url";

describe("Redis connection string", () => {
  test("REDIS_URL wins, KV_URL (Upstash on Vercel) is accepted, nothing set means off", () => {
    expect(redisUrl({ REDIS_URL: "redis://a", KV_URL: "rediss://b" })).toBe("redis://a");
    expect(redisUrl({ KV_URL: "rediss://b" })).toBe("rediss://b");
    expect(redisUrl({ REDIS_URL: "  " })).toBeNull();
    expect(redisUrl({})).toBeNull();
  });

  test("the readiness list counts KV_URL as the Redis setting", () => {
    const check = envReadiness({ KV_URL: "rediss://b" }).find((c) => c.name === "REDIS_URL");
    expect(check?.present).toBe(true);
  });
});
