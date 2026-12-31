import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { expect, test, vi } from "vitest";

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
vi.mock("@/lib/agents/emergency", () => ({
  isEmergencyStopped: async () => false,
}));

import { readWorkspaceQueue } from "@/lib/agents/scheduler";

test("flag-off queue reads only the requested workspace under an explicit transaction", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  const pg = new PGlite();
  holder.db = drizzle(pg);
  try {
    await pg.exec(`CREATE TABLE "AgentTask" (id uuid primary key, "organizationId" text, "createdAt" timestamp, payload json, title text, instruction text, "ownerAgentId" uuid, status text, "actorUserId" uuid);
      CREATE TABLE "AgentApproval" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "taskId" uuid, "organizationId" text, status text, "createdAt" timestamp NOT NULL DEFAULT now());
      INSERT INTO "AgentTask" VALUES ('11111111-1111-4111-8111-111111111111','org-a',now(),NULL,'a','a',NULL,'pending','aaaaaaaa-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222','org-b',now(),NULL,'b','b',NULL,'pending','bbbbbbbb-1111-4111-8111-111111111111');`);
    const result = await readWorkspaceQueue("org-a", 10);
    expect(result.runnable.map((task) => task.organizationId)).toEqual([
      "org-a",
    ]);
  } finally {
    await pg.close();
    holder.db = null;
    vi.unstubAllEnvs();
  }
});
