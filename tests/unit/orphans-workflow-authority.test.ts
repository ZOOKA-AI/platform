import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createOrphansWorkflowAuthority } from "@/lib/ai/tools/orphans-workflow-authority";
import type { TenantRunner, TenantTx } from "@/lib/db/tenant";
import { requireTestValue } from "@/tests/helpers/require-test-value";

vi.mock("server-only", () => ({}));
const org = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  otherOrg = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const a = "11111111-1111-4111-8111-111111111111",
  b = "22222222-2222-4222-8222-222222222222";
let db: PGlite;
const runner: TenantRunner = {
  transaction: <T>(work: (tx: TenantTx) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.exec("SET LOCAL ROLE zooka_runtime");
      return work({
        query: async <Row>(sql: string, params: unknown[] = []) => ({
          rows: (await tx.query<Row>(sql, params)).rows,
        }),
      });
    }),
};
const auth = (userId: string, organizationId = org) =>
  createOrphansWorkflowAuthority({ organizationId, userId, runner });

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE zooka_runtime NOSUPERUSER NOBYPASSRLS NOINHERIT;
    CREATE TABLE public."OrganizationMember" ("organizationId" uuid, "userId" uuid, PRIMARY KEY ("organizationId","userId"));
    GRANT SELECT ON public."OrganizationMember" TO zooka_runtime;`);
  const setup = readFileSync("scripts/orphansservice/workflow.sql", "utf8");
  await db.exec(setup);
  await db.exec(setup);
  await db.query(
    'INSERT INTO public."OrganizationMember" VALUES ($1,$2),($1,$3)',
    [org, a, b]
  );
  await db.query(
    'INSERT INTO public."OrphansWorkflowPolicy" VALUES ($1,false)',
    [org]
  );
  await db.query(
    `INSERT INTO public."OrphansWorkflowGrant" VALUES ($1,$2,true,true,'2099-01-01'),($1,$3,true,false,'2099-01-01')`,
    [org, a, b]
  );
  vi.stubEnv("ORPHANS_WORKFLOW_ORGANIZATION_ID", org);
}, 30_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.close();
});

it("requires verified service membership, an independent explicit grant and an active emergency policy", async () => {
  expect(await auth(a).canUse(true)).toBe(true);
  expect(await auth(a).canUse(false)).toBe(true);
  expect(await auth(b).canUse(false)).toBe(false);
  expect(await auth(a, otherOrg).canUse(true)).toBe(false);
  await db.query(
    'UPDATE public."OrphansWorkflowPolicy" SET stopped=true WHERE "organizationId"=$1',
    [org]
  );
  expect(await auth(a).canUse(true)).toBe(false);
  await expect(auth(a).claim("0".repeat(64), "f".repeat(64))).rejects.toThrow();
  await db.query(
    'UPDATE public."OrphansWorkflowPolicy" SET stopped=false WHERE "organizationId"=$1',
    [org]
  );
});
it("commits an idempotent one-shot receipt across users while keeping its status private to the approver", async () => {
  const key = "1".repeat(64),
    fp = "a".repeat(64);
  expect(await auth(a).claim(key, fp)).toBe(true);
  expect(await auth(a).claim(key, fp)).toBe(false);
  expect(await auth(b).claim(key, fp)).toBe(false);
  expect(await auth(b).receipt(key)).toBeNull();
  await auth(a).accept(key, fp, 202);
  expect(await auth(a).receipt(key)).toEqual({
    fingerprint: fp,
    stage: "accepted",
    httpStatus: 202,
  });
  await expect(auth(b).accept(key, fp, 202)).rejects.toThrow();
});
it("uses exclusively service configuration and registers only the dedicated catalogue", async () => {
  vi.stubEnv("N8N_WEBHOOK_TOKEN", "platform-fixture");
  vi.stubEnv("ORPHANS_N8N_WEBHOOK_TOKEN", "");
  vi.stubEnv("ORPHANS_N8N_ORIGIN", "");
  vi.stubEnv("ORPHANS_PUBLIC_CATALOGUE_MCP_URL", "");
  expect(await auth(a).n8nCredentials()).toBeNull();
  expect(await auth(a).readSecret("N8N_WEBHOOK_TOKEN")).toBe("");
  expect(auth(a).mcpServers.size).toBe(0);
  vi.stubEnv("ORPHANS_PUBLIC_CATALOGUE_MCP_TOKEN", "isolated-fixture");
  vi.stubEnv(
    "ORPHANS_PUBLIC_CATALOGUE_MCP_URL",
    "https://directory.example/mcp"
  );
  const registry = auth(a).mcpServers;
  expect([...registry.keys()]).toEqual(["orphans_service_directory"]);
  const catalogue = requireTestValue(registry.get("orphans_service_directory"));
  expect(await catalogue.token(otherOrg, async (fn) => fn())).toMatchObject({
    ok: false,
  });
  expect([...catalogue.reads.keys()]).toEqual(["list_services"]);
  expect(
    requireTestValue(catalogue.reads.get("list_services")).project({
      services: [{ id: "ref1", kind: "health", privateRecord: "secret" }],
    })
  ).toEqual({ services: [{ id: "ref1", kind: "health" }], truncated: false });
});
