import postgres from "postgres";
import { expect, test, vi } from "vitest";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

const localUrl = process.env.ZOOKA_TEST_QUEUE_PG;
const permitted = Boolean(
  localUrl &&
    process.env.ZOOKA_DISPOSABLE_PG === "1" &&
    (() => {
      try {
        const u = new URL(localUrl);
        return (
          ["127.0.0.1", "localhost"].includes(u.hostname) &&
          u.pathname === "/zooka_queue_test"
        );
      } catch {
        return false;
      }
    })()
);
vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));

test("flag-off queue respects workspace and emergency state concurrently on PostgreSQL", {
  skip: !inQueueGate && !permitted,
}, async () => {
  const url = inQueueGate
    ? (await createGateQueueDatabase("zooka_queue_test")).adminUrl
    : localUrl;
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  vi.stubEnv("DATABASE_URL", url as string);
  vi.stubEnv("POSTGRES_URL", url as string);
  const pg = postgres(url as string, { max: 2 });
  try {
    await pg.unsafe(`DROP TABLE IF EXISTS "AgentApproval"; DROP TABLE IF EXISTS "AgentTask"; DROP TABLE IF EXISTS "AgentDecision";
      CREATE TABLE "AgentTask" (id uuid primary key, "organizationId" text, "createdAt" timestamp, payload json, title text, instruction text, "ownerAgentId" uuid, status text, "actorUserId" uuid);
      CREATE TABLE "AgentApproval" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "taskId" uuid, "organizationId" text, status text, "createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "AgentDecision" ("organizationId" text, state text, "createdAt" timestamp);
      INSERT INTO "AgentTask" VALUES ('11111111-1111-4111-8111-111111111111','org-a',now(),'{"tool":"workspace_readiness_inspect"}','a','a',NULL,'pending'), ('22222222-2222-4222-8222-222222222222','org-b',now(),'{"tool":"workspace_readiness_inspect"}','b','b',NULL,'pending');`);
    const { readWorkspaceQueue } = await import("@/lib/agents/scheduler");
    const [a, b] = await Promise.all([
      readWorkspaceQueue("org-a", 10),
      readWorkspaceQueue("org-b", 10),
    ]);
    expect(a.runnable.map((task) => task.organizationId)).toEqual(["org-a"]);
    expect(b.runnable.map((task) => task.organizationId)).toEqual(["org-b"]);
    await pg.unsafe(
      `INSERT INTO "AgentDecision" VALUES ('org-b', 'EMERGENCY_STOP', now())`
    );
    const [active, stopped] = await Promise.all([
      readWorkspaceQueue("org-a", 10),
      readWorkspaceQueue("org-b", 10),
    ]);
    expect(active.runnable).toHaveLength(1);
    expect(stopped.stopped).toBe(true);
    expect(stopped.runnable).toHaveLength(0);
  } finally {
    await pg.end();
    vi.unstubAllEnvs();
  }
});
