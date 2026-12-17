import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect, test, vi } from "vitest";
import {
  createGateQueueDatabase,
  grantQueueFixtureRead,
  inQueueGate,
} from "./queue-disposable-pg";

const localAdminUrl = process.env.ZOOKA_TEST_QUEUE_LIFETIME_ADMIN;
const localRuntimeUrl = process.env.ZOOKA_TEST_QUEUE_LIFETIME_RUNTIME;
function disposable(value: string | undefined) {
  try {
    const u = new URL(value ?? "");
    return (
      ["127.0.0.1", "localhost"].includes(u.hostname) &&
      u.pathname === "/zooka_queue_lifetime_test"
    );
  } catch {
    return false;
  }
}
const permitted =
  process.env.ZOOKA_DISPOSABLE_PG === "1" &&
  disposable(localAdminUrl) &&
  disposable(localRuntimeUrl);
const holder = vi.hoisted(() => ({
  db: null as ReturnType<typeof drizzle> | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));

import { readWorkspaceQueue } from "@/lib/agents/scheduler";

test(
  "tenant context is cleared on the same pooled PostgreSQL connection",
  { skip: !inQueueGate && !permitted },
  async () => {
    const { adminUrl, runtimeUrl } = inQueueGate
      ? await createGateQueueDatabase("zooka_queue_lifetime_test")
      : { adminUrl: localAdminUrl, runtimeUrl: localRuntimeUrl };
    vi.stubEnv("TENANT_RLS_ENABLED", "off");
    const admin = postgres(adminUrl as string, { max: 1 });
    const runtime = postgres(runtimeUrl as string, { max: 1 });
    holder.db = drizzle(runtime);
    try {
      await admin.unsafe(`DROP TABLE IF EXISTS "AgentApproval"; DROP TABLE IF EXISTS "AgentTask"; DROP TABLE IF EXISTS "AgentDecision";
      CREATE TABLE "AgentTask" (id uuid primary key, "organizationId" text, "createdAt" timestamp, payload json, title text, instruction text, "ownerAgentId" uuid, status text);
      CREATE TABLE "AgentApproval" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "taskId" uuid, "organizationId" text, status text, "createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "AgentDecision" ("organizationId" text, state text, "createdAt" timestamp);
      INSERT INTO "AgentTask" VALUES ('11111111-1111-4111-8111-111111111111','org-a',now(),NULL,'a','a',NULL,'pending');
      ALTER TABLE "AgentTask" ENABLE ROW LEVEL SECURITY; ALTER TABLE "AgentTask" FORCE ROW LEVEL SECURITY;
      ALTER TABLE "AgentApproval" ENABLE ROW LEVEL SECURITY; ALTER TABLE "AgentApproval" FORCE ROW LEVEL SECURITY;
      ALTER TABLE "AgentDecision" ENABLE ROW LEVEL SECURITY; ALTER TABLE "AgentDecision" FORCE ROW LEVEL SECURITY;
      CREATE POLICY task_policy ON "AgentTask" USING ("organizationId" = current_setting('app.organization_id', true));
      CREATE POLICY approval_policy ON "AgentApproval" USING ("organizationId" = current_setting('app.organization_id', true));
      CREATE POLICY decision_policy ON "AgentDecision" USING ("organizationId" = current_setting('app.organization_id', true));`);
      await grantQueueFixtureRead(admin);
      const before =
        await runtime`select pg_backend_pid() as pid, nullif(current_setting('app.organization_id', true), '') as tenant`;
      expect(before[0].tenant).toBeNull();
      expect((await readWorkspaceQueue("org-a", 10)).runnable).toHaveLength(1);
      const after =
        await runtime`select pg_backend_pid() as pid, nullif(current_setting('app.organization_id', true), '') as tenant`;
      expect(after[0].pid).toBe(before[0].pid);
      expect(after[0].tenant).toBeNull();
      expect(
        (await runtime`select count(*)::int as n from "AgentTask"`)[0].n
      ).toBe(0);
    } finally {
      await runtime.end();
      await admin.end();
      holder.db = null;
      vi.unstubAllEnvs();
    }
  }
);
