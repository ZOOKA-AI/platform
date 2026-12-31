import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { hashSync } from "bcrypt-ts";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  checkPasswordFactor,
  factorState,
  manageFactor,
} from "@/lib/auth/password-factor";
import { loadProfile, writeProfile } from "@/lib/settings/profile-action";

vi.mock("node:crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:crypto")>();
  return {
    ...real,
    randomBytes: (size: number) =>
      size === 20
        ? Buffer.from("12345678901234567890")
        : real.randomBytes(size),
  };
});
const state = vi.hoisted(() => ({ caller: "", db: null as unknown }));
vi.mock("@/lib/db/queries", () => ({ adminDb: () => state.db }));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    user: { id: state.caller, type: "regular" },
  }),
}));

const a = "10000000-0000-4000-8000-000000000001";
const b = "10000000-0000-4000-8000-000000000002";
const pg = new PGlite();
const password = randomBytes(24).toString("hex");

beforeAll(async () => {
  vi.stubEnv(
    "WORKSPACE_SECRETS_ENCRYPTION_KEY",
    randomBytes(32).toString("base64")
  );
  const db = drizzle(pg);
  const wrap = (executor: Pick<typeof db, "execute">) => ({
    execute: async (query: Parameters<typeof db.execute>[0]) =>
      (await executor.execute(query)).rows,
  });
  state.db = {
    ...wrap(db),
    select: db.select.bind(db),
    transaction: <T>(work: (store: ReturnType<typeof wrap>) => Promise<T>) =>
      db.transaction((tx) => work(wrap(tx))),
  };
  await pg.exec('CREATE TABLE "User" (id uuid PRIMARY KEY, password text)');
  await pg.query('INSERT INTO "User" VALUES ($1, $3), ($2, $3)', [
    a,
    b,
    hashSync(password, 4),
  ]);
  if ((await factorState(a)) !== "unavailable") {
    throw new Error("Expected unavailable factor state before migration");
  }
  for (const migration of ["0091_password_factor", "0092_account_profile"]) {
    await pg.exec(
      readFileSync(`lib/db/migrations/pending/${migration}.sql`, "utf8")
    );
  }
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

it("round trips a profile under the authenticated account only", async () => {
  state.caller = a;
  const value = { name: "مستخدم تجريبي", photo: "" };
  expect(await writeProfile(a, value)).toEqual(value);
  expect(
    await writeProfile(a, { ...value, photo: "https://example.org" })
  ).toBeNull();
  state.caller = b;
  expect(await loadProfile(a)).toBeNull();
  expect(await writeProfile(a, { name: "", photo: "" })).toBeNull();
  expect(await loadProfile(b)).toEqual({ name: "", photo: "" });
  state.caller = a;
  expect(await loadProfile(a)).toEqual(value);
  await writeProfile(a, { name: "", photo: "" });
  expect(await loadProfile(a)).toEqual({ name: "", photo: "" });
});

it("enrolls, rejects reused and cross-account codes, and resets only on recovery", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(59_000);
  try {
    const setup = await manageFactor(a, "begin", password, "", "");
    if (setup?.state !== "setup") {
      throw new Error("setup failed");
    }
    expect(
      await manageFactor(a, "enable", password, "287082", setup.proof)
    ).toEqual({ state: "enabled" });
    expect(await checkPasswordFactor(a, "287082")).toBe(false);
    expect(await checkPasswordFactor(a, "")).toBe(false);
    expect(
      await manageFactor(b, "disable", password, setup.recovery, "")
    ).toBeNull();
    expect(await factorState(a)).toBe("enabled");
    now.mockReturnValue(1_111_111_109_000);
    expect(await checkPasswordFactor(a, "081804")).toBe(true);
    expect(await checkPasswordFactor(a, "081804")).toBe(false);
    expect(await checkPasswordFactor(a, setup.recovery)).toBe(true);
    expect(await factorState(a)).toBe("disabled");
  } finally {
    now.mockRestore();
  }
});
