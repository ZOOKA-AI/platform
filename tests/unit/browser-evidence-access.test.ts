import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as control } from "@/app/api/workspace/browser/sessions/[id]/control/route";
import { GET as frame } from "@/app/api/workspace/browser/sessions/[id]/frame/route";
import { POST as input } from "@/app/api/workspace/browser/sessions/[id]/input/route";
import { POST as recover } from "@/app/api/workspace/browser/sessions/[id]/recover/route";
import { GET as detail } from "@/app/api/workspace/browser/sessions/[id]/route";
import { GET as list } from "@/app/api/workspace/browser/sessions/route";
import { mayReadBrowserEvidence } from "@/lib/browser/evidence-access";
import { commanderActiveDb } from "@/lib/db/tenant-context";

const pg = new PGlite();
const database = drizzle(pg);
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return commanderActiveDb() ?? database;
  },
}));

vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (fn: unknown) => fn,
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: async () => ({ kind: "owner", ...actor }),
  callerOrganizationId: () => actor.organizationId,
  json: (data: unknown, status = 200) => Response.json(data, { status }),
}));
vi.mock("@/lib/browser/runtime", () => ({
  browserRuntime: () => ({
    observe: () => () => true,
    has: () => true,
    close: async () => true,
  }),
}));

const manager = { userId: randomUUID(), role: "admin", organizationId: "A" };
let actor = manager;
const session = {
  id: randomUUID(),
  ownerId: randomUUID(),
  taskId: randomUUID(),
  organizationId: "A",
};
const privateId = randomUUID();
const boundId = randomUUID();
const shotId = randomUUID();
const unrelatedId = randomUUID();
const otherTask = randomUUID();
const unrelated = randomUUID();

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE "AgentProject"(id uuid, "organizationId" varchar(64), PRIMARY KEY (id,"organizationId"));
    CREATE TABLE "AgentTask"(id uuid PRIMARY KEY, "organizationId" varchar(64));
    CREATE TABLE "AgentExecution"("taskId" uuid, "organizationId" varchar(64), "agentId" uuid, tool varchar(64));
    INSERT INTO "AgentTask" VALUES ('${session.taskId}', 'A'), ('${otherTask}', 'B');
    INSERT INTO "AgentExecution" VALUES
      ('${session.taskId}', 'A', '${session.ownerId}', 'browser_task_run'),
      ('${session.taskId}', 'A', '${unrelated}', 'other_tool'),
      ('${session.taskId}', 'B', '${unrelated}', 'browser_task_run'),
      ('${otherTask}', 'A', '${session.ownerId}', 'browser_task_run');
  `);
  await pg.exec(
    readFileSync("lib/db/migrations/pending/0043_browser_sessions.sql", "utf8")
  );
  await pg.exec(`
    INSERT INTO "AgentExecution" SELECT * FROM "AgentExecution";
    INSERT INTO "BrowserSession"(id,"organizationId","ownerId","taskId",status,"currentUrl") VALUES
      ('${session.id}','A','${session.ownerId}','${session.taskId}','running','worker-url'),
      ('${boundId}','A','${session.ownerId}','${session.taskId}','running','private-url'),
      ('${unrelatedId}','A','${unrelated}','${session.taskId}','running','unrelated-url'),
      ('${privateId}','A','${unrelated}',null,'running','private-url');
    INSERT INTO "BrowserEvent" ("organizationId","sessionId",seq,kind) VALUES
      ('A','${boundId}',1,'chat_bound'), ('A','${session.id}',1,'session_started');
    INSERT INTO "BrowserEvidence" (id,"organizationId","sessionId",label,url,path,bytes) VALUES
      ('${shotId}','A','${session.id}','receipt','worker-url','internal-path',123);
  `);
});
afterAll(() => pg.close());
it("keeps private captures restricted to their owner in the active workspace", async () => {
  const privateSession = { ...session, taskId: null };
  expect(await mayReadBrowserEvidence(manager, privateSession)).toBe(false);
  const owner = { ...manager, role: "member", userId: session.ownerId };
  expect(await mayReadBrowserEvidence(owner, privateSession)).toBe(true);
  expect(
    await mayReadBrowserEvidence(
      { ...owner, organizationId: "B" },
      privateSession
    )
  ).toBe(false);
});
it("permits only managers matching the worker, task, tool and workspace", async () => {
  expect(await mayReadBrowserEvidence(manager, session)).toBe(true);
  expect(
    await mayReadBrowserEvidence({ ...manager, role: "owner" }, session)
  ).toBe(true);
  expect(
    await mayReadBrowserEvidence({ ...manager, role: "member" }, session)
  ).toBe(false);
  expect(
    await mayReadBrowserEvidence(manager, { ...session, ownerId: unrelated })
  ).toBe(false);
  expect(
    await mayReadBrowserEvidence(manager, { ...session, taskId: otherTask })
  ).toBe(false);
});

const request = (body?: object) =>
  new Request(
    "https://example.test/",
    body && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }
  );
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const command = (id: string, action: string) =>
  control(request({ action }), context(id));

it("lists a verified worker once and exposes only the evidence metadata", async () => {
  actor = manager;
  const worker = {
    id: session.id,
    taskId: session.taskId,
    status: "running",
    createdAt: expect.any(String),
    workerManaged: true,
  };
  expect(await (await list(request())).json()).toEqual({ sessions: [worker] });
  expect(await (await detail(request(), context(session.id))).json()).toEqual({
    session: worker,
    events: [],
    evidence: [
      {
        id: shotId,
        label: "receipt",
        bytes: 123,
        createdAt: expect.any(String),
      },
    ],
    runtime: { live: false, broken: false, engine: null },
  });
  for (const id of [privateId, boundId, unrelatedId]) {
    expect((await detail(request(), context(id))).status).toBe(404);
    for (const action of ["pause", "stop"]) {
      expect((await command(id, action)).status).toBe(404);
    }
  }
});

it("denies discovery and control to nonmanagers and other workspaces", async () => {
  for (const caller of [
    { ...manager, role: "member" },
    { ...manager, organizationId: "B" },
  ]) {
    actor = caller;
    expect(await (await list(request())).json()).toEqual({ sessions: [] });
    expect((await detail(request(), context(session.id))).status).toBe(404);
    for (const action of ["pause", "stop"]) {
      expect((await command(session.id, action)).status).toBe(404);
    }
  }
});

it("allows manager pause and stop without granting other controls or live access", async () => {
  actor = manager;
  const ctx = context(session.id);
  for (const action of ["start", "take_over", "return_control", "resume"]) {
    expect((await command(session.id, action)).status).toBe(404);
  }
  expect((await frame(request(), ctx)).status).toBe(404);
  expect(
    (await input(request({ kind: "scroll", deltaY: 100 }), ctx)).status
  ).toBe(404);
  expect((await recover(request({}), ctx)).status).toBe(404);
  for (const [action, status, role] of [
    ["pause", "paused", "admin"],
    ["stop", "stopped", "owner"],
  ]) {
    actor = { ...manager, role };
    const response = await command(session.id, action);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      session: {
        id: session.id,
        taskId: session.taskId,
        status,
        createdAt: expect.any(String),
        workerManaged: true,
      },
      events: [],
    });
  }
  expect((await (await detail(request(), ctx)).json()).evidence[0].id).toBe(
    shotId
  );
});
