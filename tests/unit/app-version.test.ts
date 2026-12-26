import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }));

import { GET } from "@/app/app-version.json/route";

afterEach(() => vi.unstubAllEnvs());

test("returns the public deployment revision with no caching or credentials", async () => {
  vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_example");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "4b0b31bc");
  vi.stubEnv("ZOOKA_RELEASE_VERSION", "self-hosted.6");
  const response = await GET();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ version: "dpl_example" });
});

test("a self-hosted revision can be selected and an invalid value stays private", async () => {
  vi.stubEnv("VERCEL_DEPLOYMENT_ID", "");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
  vi.stubEnv("ZOOKA_RELEASE_VERSION", "self-hosted.6");
  expect(await (await GET()).json()).toEqual({ version: "self-hosted.6" });
  vi.stubEnv("ZOOKA_RELEASE_VERSION", "invalid://fixture");
  expect(await (await GET()).json()).toEqual({ version: null });
});
