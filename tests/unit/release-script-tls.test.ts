import { rootCertificates } from "node:tls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SUPABASE_ROOT_CA } from "@/lib/db/tls-options.mjs";

const mocks = vi.hoisted(() => ({
  constructors: [] as Array<{ url: string; options: Record<string, unknown> }>,
  databaseFailure: new Error("synthetic database stop before network"),
  processExit: new Error("synthetic process exit"),
}));

vi.mock("postgres", () => ({
  default: vi.fn((url: string, options: Record<string, unknown>) => {
    mocks.constructors.push({ url, options });
    return Object.assign(vi.fn().mockRejectedValue(mocks.databaseFailure), {
      begin: vi.fn().mockRejectedValue(mocks.databaseFailure),
      end: vi.fn().mockResolvedValue(undefined),
    });
  }),
}));

// The restore CLI's existing finalizer uses fixed /tmp dump paths. This wiring
// test must never remove another operation's files, and never reaches pg_dump.
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  rm: vi.fn().mockResolvedValue(undefined),
}));

const scripts = [
  ["migration plan", () => import("@/scripts/release/migration-plan.mjs")],
  ["daily report", () => import("@/scripts/release/daily-ops-report.mjs")],
  ["restore source", () => import("@/scripts/release/restore-drill.mjs")],
] as const;
const project = "aaaaaaaaaaaaaaaaaaaa";
const pooler = "aws-1-ap-southeast-1.pooler.supabase.com";
const source = `postgresql://fixture.${project}:synthetic-password@${pooler}:6543/postgres?sslmode=verify-full`;
const target = "postgresql://fixture:synthetic-password@127.0.0.1:5433/fixture";

beforeEach(() => {
  vi.resetModules();
  mocks.constructors.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw mocks.processExit;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("unexpected network request");
    })
  );
  vi.stubEnv("TARGET_URL", target);
  // These tests cover the local (admin) mode; the GitHub public mode is covered in
  // public-workflow-output.test.ts. CI sets GITHUB_ACTIONS=true, so unset it here.
  vi.stubEnv("GITHUB_ACTIONS", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("release CLI database TLS wiring", () => {
  it.each(scripts)(
    "uses verified Supabase trust in the actual %s client",
    async (name, run) => {
      vi.stubEnv(
        "DATABASE_URL",
        name === "restore source"
          ? "postgresql://fixture@unused.invalid/postgres"
          : source
      );
      vi.stubEnv("SOURCE_URL", source);
      await expect(run()).rejects.toBe(
        name === "migration plan" ? mocks.databaseFailure : mocks.processExit
      );
      expect(mocks.constructors[0]?.url).toBe(source);
      const ssl = mocks.constructors[0]?.options.ssl;
      expect(ssl).toEqual({
        ca: [...rootCertificates, SUPABASE_ROOT_CA],
        rejectUnauthorized: true,
      });
      for (const field of [
        "servername",
        "checkServerIdentity",
        "socket",
        "secureContext",
      ]) {
        expect(Object.hasOwn(ssl as object, field)).toBe(false);
      }
      expect(mocks.constructors[0]?.options.prepare).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      if (name === "restore source") {
        expect(mocks.constructors[1]).toEqual({
          url: target,
          options: { max: 1, onnotice: expect.any(Function) },
        });
      }
    }
  );

  it.each(scripts)(
    "preserves existing TLS options for a non-Supabase %s source",
    async (name, run) => {
      const url = source.replace(pooler, "database.example.invalid");
      vi.stubEnv("DATABASE_URL", url);
      vi.stubEnv("SOURCE_URL", url);
      await expect(run()).rejects.toBe(
        name === "migration plan" ? mocks.databaseFailure : mocks.processExit
      );
      expect(mocks.constructors[0]?.url).toBe(url);
      expect(Object.hasOwn(mocks.constructors[0]?.options ?? {}, "ssl")).toBe(
        false
      );
      if (name === "restore source") {
        expect(mocks.constructors[1]).toEqual({
          url: target,
          options: { max: 1, onnotice: expect.any(Function) },
        });
      }
    }
  );
});
