import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ tag: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("postgres", () => ({ default: () => mocks.tag }));
vi.mock("@/lib/db/connection-policy", () => ({
  assertDatabaseBinding: vi.fn(),
  sameDatabaseTarget: () => true,
  DatabaseBindingError: Error,
}));
vi.mock("@/lib/db/pool-lifecycle", () => ({
  attachPostgresPool: (factory: () => unknown) => factory(),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/tenant", () => ({ tenantScopeEnabled: () => true }));
vi.mock("@/lib/db/tls-options.mjs", () => ({ postgresTlsOptions: () => ({}) }));

import { findAccountIdentityByActor } from "@/lib/db/account-auth-v1";

afterEach(() => vi.unstubAllEnvs());

describe("owner identity lookup on the restricted auth connection", () => {
  it("looks up an exact actor and projects only identity, never the verifier", async () => {
    vi.stubEnv(
      "DATABASE_URL_ACCOUNT_AUTH",
      "postgres://account@example.invalid/qa"
    );
    vi.stubEnv("DATABASE_URL_SERVICE", "postgres://service@example.invalid/qa");
    const actor = "10000000-0000-4000-8000-000000000001";
    mocks.tag.mockResolvedValueOnce([
      { id: actor, email: "owner@example.invalid" },
    ]);
    await expect(findAccountIdentityByActor(actor)).resolves.toEqual({
      id: actor,
      email: "owner@example.invalid",
    });
    const [template, argument] = mocks.tag.mock.calls[0];
    expect(template.join(" ")).toContain(
      "SELECT id,email FROM zooka_auth_v1.identity_by_actor("
    );
    expect(template.join(" ")).not.toContain("password");
    expect(argument).toBe(actor);
    mocks.tag.mockResolvedValueOnce([]);
    await expect(findAccountIdentityByActor(actor)).resolves.toBeNull();
  });

  it("uses that identity lookup for entitlements before the legacy service projection", () => {
    const source = readFileSync(
      new URL("../../lib/db/queries.ts", import.meta.url),
      "utf8"
    );
    const body = source.split(
      "export async function getUserEmailById(userId: string) {"
    )[1];
    expect(body).toMatch(
      /^\s*if \(accountAuthV1Enabled\(\)\) \{\s*return \(await findAccountIdentityByActor\(userId\)\)\?\.email \?\? null;/
    );
  });
});
