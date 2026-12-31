import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as control } from "@/app/api/workspace/browser/sessions/[id]/control/route";
import { GET as evidence } from "@/app/api/workspace/browser/sessions/[id]/evidence/[evidenceId]/route";
import { GET as frame } from "@/app/api/workspace/browser/sessions/[id]/frame/route";
import { POST as input } from "@/app/api/workspace/browser/sessions/[id]/input/route";
import { POST as recover } from "@/app/api/workspace/browser/sessions/[id]/recover/route";
import { GET as detail } from "@/app/api/workspace/browser/sessions/[id]/route";
import { GET as list } from "@/app/api/workspace/browser/sessions/route";
import { commanderActiveDb } from "@/lib/db/tenant-context";

const pg = new PGlite();
const database = drizzle(pg);
const workspace = randomUUID();
const otherWorkspace = randomUUID();
const sessionOwner = randomUUID();
const manager = randomUUID();
const legacyAgent = randomUUID();
const session = randomUUID();
const legacySession = randomUUID();
const inconsistentSession = randomUUID();
const task = randomUUID();
const managerTask = randomUUID();
const evidenceId = randomUUID();
const directory = mkdtempSync(join(tmpdir(), "zooka-owner-evidence-"));
const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
let actor = { userId: manager, role: "admin", organizationId: workspace };

vi.mock("@/lib/db/queries", () => ({
  get db() {
    return commanderActiveDb() ?? database;
  },
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: async () => ({ kind: "owner", ...actor }),
  callerOrganizationId: () => actor.organizationId,
  json: (data: unknown, status = 200) => Response.json(data, { status }),
}));
vi.mock("@/lib/browser/runtime", () => ({
  browserRuntime: () => ({
    health: () => ({ live: false, crashed: null }),
    version: () => "test",
  }),
}));

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE "AgentProject"(id uuid, "organizationId" varchar(64), PRIMARY KEY (id,"organizationId"));
    CREATE TABLE "AgentTask"(id uuid PRIMARY KEY, "organizationId" varchar(64), "actorUserId" uuid);
    CREATE TABLE "OrganizationMember"("organizationId" uuid, "userId" uuid);
    INSERT INTO "OrganizationMember" VALUES
      ('${workspace}', '${sessionOwner}'), ('${workspace}', '${manager}'), ('${otherWorkspace}', '${sessionOwner}');
    INSERT INTO "AgentTask" VALUES
      ('${task}', '${workspace}', '${sessionOwner}'), ('${managerTask}', '${workspace}', '${manager}');
  `);
  await pg.exec(
    readFileSync("lib/db/migrations/pending/0043_browser_sessions.sql", "utf8")
  );
  await pg.query(
    `
    INSERT INTO "BrowserSession" (id,"organizationId","ownerId","taskId",status,"expiresAt") VALUES
      ($1,$4,$5,$7,'stopped', now() + interval '10 minutes'),
      ($2,$4,$6,$7,'stopped', now() + interval '10 minutes'),
      ($3,$4,$5,$8,'stopped', now() + interval '10 minutes')
  `,
    [
      session,
      legacySession,
      inconsistentSession,
      workspace,
      sessionOwner,
      legacyAgent,
      task,
      managerTask,
    ]
  );
  const path = join(directory, "fixture.png");
  writeFileSync(path, image);
  await pg.query(
    `
    INSERT INTO "BrowserEvidence"(id,"organizationId","sessionId",label,path,bytes)
    VALUES ($1,$2,$3,'fixture',$4,$5)
  `,
    [evidenceId, workspace, session, path, image.length]
  );
});

afterAll(async () => {
  await pg.close();
  rmSync(directory, { recursive: true, force: true });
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
const evidenceContext = {
  params: Promise.resolve({ id: session, evidenceId }),
};

it("lets the authenticated task actor see their own session and evidence", async () => {
  actor = { userId: sessionOwner, role: "member", organizationId: workspace };
  expect(
    (await (await list(request())).json()).sessions.map(
      ({ id }: { id: string }) => id
    )
  ).toEqual([session]);
  expect((await detail(request(), context(session))).status).toBe(200);
  const screenshot = await evidence(request(), evidenceContext);
  expect(screenshot.status).toBe(200);
  expect(Buffer.from(await screenshot.arrayBuffer())).toEqual(image);
  expect((await detail(request(), context(inconsistentSession))).status).toBe(
    404
  );
});

it("refuses old worker ownership and denies admins, other members and other workspaces", async () => {
  for (const caller of [
    { userId: manager, role: "admin", organizationId: workspace },
    { userId: manager, role: "owner", organizationId: workspace },
    { userId: manager, role: "member", organizationId: workspace },
    { userId: sessionOwner, role: "member", organizationId: otherWorkspace },
  ]) {
    actor = caller;
    expect(await (await list(request())).json()).toEqual({ sessions: [] });
    for (const id of [session, legacySession, inconsistentSession]) {
      expect((await detail(request(), context(id))).status).toBe(404);
      expect(
        (await control(request({ action: "stop" }), context(id))).status
      ).toBe(404);
    }
    expect((await evidence(request(), evidenceContext)).status).toBe(404);
    expect((await frame(request(), context(session))).status).toBe(404);
    expect(
      (await input(request({ kind: "scroll", deltaY: 100 }), context(session)))
        .status
    ).toBe(404);
    expect((await recover(request({}), context(session))).status).toBe(404);
  }
});
