import type postgres from "postgres";
import { describe, expect, test } from "vitest";
import {
  assertLiveFixtureTarget,
  requireLiveFixtureConfiguration,
} from "../helpers/live-fixture-target";

const valid = {
  ZOOKA_LIVE_DISPOSABLE: "1",
  ZOOKA_LIVE_DB_NAME: "zooka_live_acceptance",
  ZOOKA_TEST_PG_ADMIN:
    "postgresql://admin:synthetic@127.0.0.1:5432/zooka_live_acceptance",
  ZOOKA_TEST_PG_RUNTIME:
    "postgresql://runtime:synthetic@127.0.0.1:5432/zooka_live_acceptance",
  LIVE_GITHUB_REPO: "ZOOKA-AI/platform",
  LIVE_GITHUB_TOKEN: "synthetic-token",
  WORKER_GITHUB_TOKEN: "synthetic-token",
  LIVE_VERCEL_TOKEN: "synthetic-token",
  LIVE_VERCEL_PROJECT_ID: "prj_synthetic",
};

describe("live fixture fails closed before database mutation", () => {
  test("allows explicit disposable local fixture for both opted-in suites", () => {
    for (const kind of ["e2e", "worker"] as const) {
      expect(requireLiveFixtureConfiguration(valid, kind)).toEqual({
        name: "zooka_live_acceptance",
        repo: "ZOOKA-AI/platform",
      });
    }
  });
  test.each([
    ["missing disposable consent", { ZOOKA_LIVE_DISPOSABLE: undefined }],
    ["non-dedicated name", { ZOOKA_LIVE_DB_NAME: "postgres" }],
    [
      "hosted admin",
      {
        ZOOKA_TEST_PG_ADMIN:
          "postgresql://admin:synthetic@db.example.invalid:5432/zooka_live_acceptance",
      },
    ],
    [
      "hosted runtime",
      {
        ZOOKA_TEST_PG_RUNTIME:
          "postgresql://runtime:synthetic@db.example.invalid:5432/zooka_live_acceptance",
      },
    ],
    [
      "different database",
      {
        ZOOKA_TEST_PG_RUNTIME:
          "postgresql://runtime:synthetic@127.0.0.1:5432/zooka_live_other",
      },
    ],
    [
      "different port",
      {
        ZOOKA_TEST_PG_RUNTIME:
          "postgresql://runtime:synthetic@127.0.0.1:6432/zooka_live_acceptance",
      },
    ],
    ["same role", { ZOOKA_TEST_PG_RUNTIME: valid.ZOOKA_TEST_PG_ADMIN }],
    [
      "host override",
      {
        ZOOKA_TEST_PG_ADMIN: `${valid.ZOOKA_TEST_PG_ADMIN}?host=db.example.invalid`,
      },
    ],
    ["repo outside scope", { LIVE_GITHUB_REPO: "unrelated/private" }],
    ["missing Github credential", { LIVE_GITHUB_TOKEN: undefined }],
    ["missing Vercel project", { LIVE_VERCEL_PROJECT_ID: undefined }],
    ["missing Vercel credential", { LIVE_VERCEL_TOKEN: undefined }],
  ] as const)("rejects %s", (_label, overrides) => {
    expect(() =>
      requireLiveFixtureConfiguration({ ...valid, ...overrides }, "e2e")
    ).toThrow();
  });
  test("worker requires its own credential", () => {
    expect(() =>
      requireLiveFixtureConfiguration(
        { ...valid, WORKER_GITHUB_TOKEN: undefined },
        "worker"
      )
    ).toThrow();
  });
  const sql = (name: string, address: string | null) =>
    (async () => [{ name, address }]) as unknown as postgres.Sql;
  test("accepts matching connected database, not just URL", async () => {
    await expect(
      assertLiveFixtureTarget(
        sql("zooka_live_acceptance", "127.0.0.1"),
        "zooka_live_acceptance"
      )
    ).resolves.toBeUndefined();
  });
  test.each([
    ["production", "127.0.0.1"],
    ["zooka_live_acceptance", "10.0.0.1"],
    ["zooka_live_acceptance", null],
  ] as const)("rejects connected target %s at %s", async (name, address) => {
    await expect(
      assertLiveFixtureTarget(sql(name, address), "zooka_live_acceptance")
    ).rejects.toThrow("not the declared disposable local");
  });
});
