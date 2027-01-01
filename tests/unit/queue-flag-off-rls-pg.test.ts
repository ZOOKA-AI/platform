import postgres from "postgres";
import { expect, test, vi } from "vitest";
import {
  createGateQueueDatabase,
  grantQueueFixtureRead,
  inQueueGate,
} from "./queue-disposable-pg";

const localAdminUrl = process.env.ZOOKA_TEST_QUEUE_ADMIN;
const localRuntimeUrl = process.env.ZOOKA_TEST_QUEUE_RUNTIME;
function disposable(value: string | undefined) {
  try {
    const u = new URL(value ?? "");
    return (
      ["127.0.0.1", "localhost"].includes(u.hostname) &&
      u.pathname === "/zooka_queue_rls_test"
    );
  } catch {
    return false;
  }
}
const permitted =
  process.env.ZOOKA_DISPOSABLE_PG === "1" &&
  disposable(localAdminUrl) &&
  disposable(localRuntimeUrl);
vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));

test("flag-off queue sets tenant context for an RLS-limited role", {
  skip: !inQueueGate && !permitted,
}, async () => {
  const { adminUrl, runtimeUrl } = inQueueGate
    ? await createGateQueueDatabase("zooka_queue_rls_test")
    : { adminUrl: localAdminUrl, runtimeUrl: localRuntimeUrl };
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  vi.stubEnv("DATABASE_URL", runtimeUrl as string);
  vi.stubEnv("POSTGRES_URL", runtimeUrl as string);
  const admin = postgres(adminUrl as string, { max: 1 });
  const runtime = postgres(runtimeUrl as string, { max: 1 });
  try {
    await admin.unsafe(`DROP TABLE IF EXISTS "AgentApproval"; DROP TABLE IF EXISTS "AgentTask"; DROP TABLE IF EXISTS "AgentDecision"; DROP TABLE IF EXISTS "OrganizationMember";
      CREATE TABLE "AgentTask" (id uuid primary key, "organizationId" text, "createdAt" timestamp, payload json, title text, instruction text, "ownerAgentId" uuid, status text, "actorUserId" uuid);
      CREATE TABLE "AgentApproval" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "taskId" uuid, "organizationId" text, status text, "createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "AgentDecision" ("organizationId" text, state text, "createdAt" timestamp);
      CREATE TABLE "OrganizationMember" ("organizationId" text, "userId" text);
      CREATE OR REPLACE FUNCTION public.app_tenant_subject() RETURNS text LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', nullif(current_setting('request.jwt.claim.sub', true), ''))
      $$;
      CREATE OR REPLACE FUNCTION public.app_is_org_member(org text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
        SELECT CASE WHEN org IS NULL OR org = '' THEN false WHEN public.app_tenant_subject() IS NULL THEN true
          ELSE EXISTS (SELECT 1 FROM public."OrganizationMember" m WHERE m."organizationId"::text = org AND m."userId"::text = public.app_tenant_subject()) END
      $$;
      INSERT INTO "AgentTask" VALUES ('11111111-1111-4111-8111-111111111111','org-a',now(),'{"tool":"workspace_readiness_inspect"}','a','a',NULL,'pending'), ('22222222-2222-4222-8222-222222222222','org-b',now(),'{"tool":"workspace_readiness_inspect"}','b','b',NULL,'pending');
      INSERT INTO "AgentDecision" VALUES ('org-b','EMERGENCY_STOP',now());
      ALTER TABLE "AgentTask" ENABLE ROW LEVEL SECURITY; ALTER TABLE "AgentTask" FORCE ROW LEVEL SECURITY;
      ALTER TABLE "AgentApproval" ENABLE ROW LEVEL SECURITY; ALTER TABLE "AgentApproval" FORCE ROW LEVEL SECURITY;
      ALTER TABLE "AgentDecision" ENABLE ROW LEVEL SECURITY; ALTER TABLE "AgentDecision" FORCE ROW LEVEL SECURITY;
      CREATE POLICY queue_task ON "AgentTask" USING ("organizationId" = current_setting('app.organization_id', true) AND public.app_is_org_member(current_setting('app.organization_id', true)));
      CREATE POLICY queue_approval ON "AgentApproval" USING ("organizationId" = current_setting('app.organization_id', true) AND public.app_is_org_member(current_setting('app.organization_id', true)));
      CREATE POLICY queue_decision ON "AgentDecision" USING ("organizationId" = current_setting('app.organization_id', true) AND public.app_is_org_member(current_setting('app.organization_id', true)));`);
    await grantQueueFixtureRead(admin);
    const rows = await runtime`select count(*)::int as n from "AgentTask"`;
    expect(rows[0].n).toBe(0);
    const { readWorkspaceQueue } = await import("@/lib/agents/scheduler");
    const [a, b] = await Promise.all([
      readWorkspaceQueue("org-a", 10),
      readWorkspaceQueue("org-b", 10),
    ]);
    expect(a.runnable.map((task) => task.organizationId)).toEqual(["org-a"]);
    expect(b.stopped).toBe(true);
    expect(b.runnable).toHaveLength(0);
    const after = await runtime`select count(*)::int as n from "AgentTask"`;
    expect(after[0].n).toBe(0);
  } finally {
    await runtime.end();
    await admin.end();
    vi.unstubAllEnvs();
  }
});
