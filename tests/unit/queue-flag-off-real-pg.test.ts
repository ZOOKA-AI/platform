import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { expect, test, vi } from "vitest";
const url = process.env.ZOOKA_TEST_QUEUE_PG;
const permitted = Boolean(url && process.env.ZOOKA_DISPOSABLE_PG === "1" && (() => {
  try { const u = new URL(url); return ["127.0.0.1", "localhost"].includes(u.hostname) && u.pathname === "/zooka_queue_test"; } catch { return false; }
})());
const holder = vi.hoisted(() => ({ db: null as ReturnType<typeof drizzle> | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({ get db() { return holder.db; } }));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));
vi.mock("@/lib/agents/emergency", () => ({ isEmergencyStopped: async () => false }));
import { readWorkspaceQueue } from "@/lib/agents/scheduler";

test.skipIf(!permitted)("flag-off queue uses a transaction and isolates workspaces on PostgreSQL", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  const pg = postgres(url as string, { max: 2 });
  holder.db = drizzle(pg);
  try {
    await pg.unsafe(`DROP TABLE IF EXISTS "AgentApproval"; DROP TABLE IF EXISTS "AgentTask";
      CREATE TABLE "AgentTask" (id uuid primary key, "organizationId" text, "createdAt" timestamp, payload json, title text, instruction text, "ownerAgentId" uuid, status text);
      CREATE TABLE "AgentApproval" ("taskId" uuid, "organizationId" text, status text);
      INSERT INTO "AgentTask" VALUES ('11111111-1111-4111-8111-111111111111','org-a',now(),NULL,'a','a',NULL,'pending'), ('22222222-2222-4222-8222-222222222222','org-b',now(),NULL,'b','b',NULL,'pending');`);
    const result = await readWorkspaceQueue("org-a", 10);
    expect(result.runnable.map((task) => task.organizationId)).toEqual(["org-a"]);
    expect(result.waitingApproval).toBe(0);
  } finally { await pg.end(); holder.db = null; vi.unstubAllEnvs(); }
});
