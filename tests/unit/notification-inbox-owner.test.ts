import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Inbox } from "@/lib/notifications/inbox";

const state = vi.hoisted(() => ({
  database: undefined as ReturnType<typeof drizzle> | undefined,
  userId: "",
  organizationId: "",
  scopes: [] as [string, string][],
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: state.organizationId,
    user: { id: state.userId, type: "regular" },
    role: "member",
  }),
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  // Keep scope calls observable; each case selects the SQL role explicitly.
  withCommanderScope: (
    workspace: string,
    work: () => Promise<unknown>,
    viewer: string
  ) => {
    state.scopes.push([workspace, viewer]);
    return work();
  },
}));
vi.mock("@/lib/db/queries", () => ({
  db: {
    execute: async (query: SQL) => {
      if (!state.database) {
        throw new Error("inbox fixture not initialized");
      }
      // The production driver returns an array; PGlite returns a rows envelope.
      return (await state.database.execute(query)).rows;
    },
  },
}));
vi.mock("@/lib/integrations/personal-store", () => ({
  listPersonalIntegrationConnections: async () => [],
}));

import { GET } from "@/app/api/notifications/inbox/route";

const org = randomUUID();
const otherOrg = randomUUID();
const ownerA = randomUUID();
const ownerB = randomUUID();
const pg = new PGlite();

async function task(
  workspace: string,
  actor: string | null,
  title: string,
  tool: string
) {
  const id = randomUUID();
  await pg.query(
    `INSERT INTO "AgentTask"
      (id,"organizationId","actorUserId",title,status,payload,"createdAt")
      VALUES ($1,$2,$3,$4,'completed',$5::jsonb,'2026-01-01T00:00:00Z')`,
    [id, workspace, actor, title, JSON.stringify({ tool })]
  );
  return id;
}

async function approval(
  workspace: string,
  taskId: string | null,
  date = "2026-01-02T00:00:00Z"
) {
  await pg.query(
    `INSERT INTO "AgentApproval" (id,"organizationId","taskId",status,"createdAt")
      VALUES ($1,$2,$3,'pending',$4)`,
    [randomUUID(), workspace, taskId, date]
  );
}

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE "AgentTask" (
      id uuid PRIMARY KEY, "organizationId" varchar NOT NULL,
      "actorUserId" uuid, title text, status text, payload jsonb,
      "createdAt" timestamptz, "reportedAt" timestamptz
    );
    CREATE TABLE "AgentApproval" (
      id uuid PRIMARY KEY, "organizationId" varchar NOT NULL,
      "taskId" uuid REFERENCES "AgentTask"(id), status text,
      "createdAt" timestamptz
    );
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid);
    CREATE TABLE "AgentSchedule" (id uuid PRIMARY KEY, "organizationId" varchar, tool text);
    CREATE TABLE "WorkspaceSecret" (id uuid PRIMARY KEY);
    CREATE TABLE "AgentExecution" (id uuid PRIMARY KEY, "organizationId" varchar, "taskId" uuid);
    CREATE TABLE "AgentDecision" (id uuid PRIMARY KEY, "organizationId" varchar, "taskId" uuid);
  `);
  // Replay the real personal actor RLS migration on an isolated minimal schema.
  await pg.exec(
    readFileSync(
      "lib/db/migrations/pending/0083_task_actor_identity.sql",
      "utf8"
    )
  );
  await pg.exec(`
    CREATE POLICY tenant_task ON "AgentTask" FOR ALL
      USING ("organizationId" = current_setting('app.organization_id', true));
    CREATE POLICY tenant_approval ON "AgentApproval" FOR ALL
      USING ("organizationId" = current_setting('app.organization_id', true));
    CREATE ROLE inbox_fixture_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO inbox_fixture_reader;
    GRANT SELECT ON "AgentTask", "AgentApproval", "OrganizationMember" TO inbox_fixture_reader;
  `);
  await pg.query(
    'INSERT INTO "OrganizationMember" VALUES ($1,$2),($1,$3),($4,$2)',
    [org, ownerA, ownerB, otherOrg]
  );
  state.database = drizzle(pg);
  const a = await task(org, ownerA, "private A", "github_repo_inspect");
  const b = await task(org, ownerB, "private B", "github_repo_inspect");
  const internal = await task(org, null, "shared internal", "load_skill");
  const legacy = await task(
    org,
    null,
    "ambiguous legacy",
    "github_repo_inspect"
  );
  const foreign = await task(
    otherOrg,
    ownerA,
    "foreign private",
    "github_repo_inspect"
  );
  const foreignInternal = await task(
    otherOrg,
    null,
    "foreign internal",
    "load_skill"
  );
  await approval(org, a, "2026-01-01T00:00:00Z");
  await approval(org, a); // only the newest approval for the same task
  await approval(org, b);
  await approval(org, internal);
  await approval(org, legacy);
  await approval(org, null); // standalone approval remains workspace-visible
  await approval(org, foreign); // corrupt cross-tenant link must fail closed
  await approval(otherOrg, a); // foreign approval must not reach the workspace
  await approval(otherOrg, foreign);
  await approval(otherOrg, foreignInternal);
  await approval(otherOrg, null);
});
afterAll(() => pg.close());

it.each([
  { viewer: ownerA, ownTitle: "private A", enforceRls: false },
  { viewer: ownerB, ownTitle: "private B", enforceRls: false },
  { viewer: ownerA, ownTitle: "private A", enforceRls: true },
  { viewer: ownerB, ownTitle: "private B", enforceRls: true },
])(
  "returns only caller and allowed internal rows (RLS=$enforceRls)",
  async ({ viewer, ownTitle, enforceRls }) => {
    state.userId = viewer;
    state.organizationId = org;
    state.scopes = [];
    await pg.query(
      "SELECT set_config('app.organization_id',$1,false), set_config('app.user_id',$2,false)",
      [org, viewer]
    );
    if (enforceRls) {
      await pg.exec("SET ROLE inbox_fixture_reader");
    }
    try {
      const response = await GET();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(state.scopes).toEqual([
        [org, viewer],
        [org, viewer],
        [org, viewer],
      ]);
      const inbox: Inbox = await response.json();
      expect(inbox.unavailable).toEqual([]);
      expect(inbox.userId).toBe(viewer);
      expect(inbox.organizationId).toBe(org);
      const tasks = inbox.items
        .filter((item) => item.category === "task")
        .map((item) => item.title)
        .sort();
      const approvals = inbox.items
        .filter((item) => item.category === "approval")
        .map((item) => item.title);
      expect(tasks).toEqual([ownTitle, "shared internal"].sort());
      expect(approvals).toHaveLength(3);
      expect(approvals).toEqual(
        expect.arrayContaining([ownTitle, "shared internal", null])
      );
    } finally {
      if (enforceRls) {
        await pg.exec("RESET ROLE");
      }
    }
  }
);
