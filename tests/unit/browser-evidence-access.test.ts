import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mayReadBrowserEvidence } from "@/lib/browser/evidence-access";

const pg = new PGlite();
const database = drizzle(pg);
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return database;
  },
}));

const manager = { userId: randomUUID(), role: "admin", organizationId: "A" };
const session = {
  ownerId: randomUUID(),
  taskId: randomUUID(),
  organizationId: "A",
};
const otherTask = randomUUID();
const unrelated = randomUUID();

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE "AgentTask"(id uuid PRIMARY KEY, "organizationId" varchar(64));
    CREATE TABLE "AgentExecution"("taskId" uuid, "organizationId" varchar(64), "agentId" uuid, tool varchar(64));
    INSERT INTO "AgentTask" VALUES ('${session.taskId}', 'A'), ('${otherTask}', 'B');
    INSERT INTO "AgentExecution" VALUES
      ('${session.taskId}', 'A', '${session.ownerId}', 'browser_task_run'),
      ('${session.taskId}', 'A', '${unrelated}', 'other_tool'),
      ('${session.taskId}', 'B', '${unrelated}', 'browser_task_run'),
      ('${otherTask}', 'A', '${session.ownerId}', 'browser_task_run');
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
