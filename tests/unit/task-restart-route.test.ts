import assert from "node:assert/strict";
import { beforeEach, describe, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  caller: null as unknown,
  restartCalls: [] as Record<string, unknown>[],
  restartResult: { ok: true, task: { id: "new-task" } } as unknown,
  runCalls: [] as string[],
  ranNow: {
    ok: true,
    status: "completed",
    summary: "Readiness: 4 checks",
    evidence: { report: "r1" },
  } as unknown,
  taskStatus: "completed" as string | null,
}));

vi.mock("@/lib/agents/auth", () => {
  const callerOrganizationId = (caller: {
    kind: string;
    organizationId?: string;
    agent?: { organizationId: string };
  }) =>
    caller.kind === "agent"
      ? (caller.agent?.organizationId ?? "")
      : (caller.organizationId ?? "");
  const canManage = (caller: { kind: string; role?: string }) =>
    caller.kind === "owner" &&
    (caller.role === "owner" || caller.role === "admin");
  return {
    resolveCaller: async () => state.caller,
    callerOrganizationId,
    canManage,
    json: (data: unknown, status = 200) => Response.json(data, { status }),
    unauthorized: () =>
      Response.json({ error: "unauthorized" }, { status: 401 }),
    forbidden: (reason: string) =>
      Response.json({ error: "forbidden", reason }, { status: 403 }),
    badRequest: (reason: string) =>
      Response.json({ error: "bad_request", reason }, { status: 400 }),
  };
});
vi.mock("@/lib/agents/command-center", () => ({
  restartTask: async (input: Record<string, unknown>) => {
    state.restartCalls.push(input);
    return state.restartResult;
  },
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (...args: unknown[]) =>
      handler(...args),
}));
// after() runs the queued work once the response is sent; here it is collected and run on demand.
const pending = vi.hoisted(() => ({
  work: [] as Array<() => Promise<unknown>>,
}));
vi.mock("next/server", () => ({
  after: (work: () => Promise<unknown>) => {
    pending.work.push(work);
  },
}));
vi.mock("@/lib/agents/run-owned-task", () => ({
  runOwnedTask: async (_org: string, taskId: string) => {
    state.runCalls.push(taskId);
    return state.ranNow;
  },
  taskStatusAfterRun: async () => state.taskStatus,
}));

import { POST } from "@/app/api/agents/tasks/[id]/restart/route";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const TASK = "33333333-3333-4333-8333-333333333333";
const owner = (role = "owner") => ({
  kind: "owner",
  userId: "user-1",
  organizationId: ORG_A,
  role,
});
const call = (body: unknown = { reason: "again" }) =>
  POST(
    new Request(`http://localhost/api/agents/tasks/${TASK}/restart`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: TASK }) }
  );

describe("starting a new run of a finished task", () => {
  beforeEach(() => {
    state.restartCalls = [];
    state.runCalls = [];
    state.restartResult = { ok: true, task: { id: "new-task" }, reused: false };
    state.taskStatus = "completed";
    pending.work = [];
  });

  test("no session, an agent key or a member cannot start one, and nothing is written", async () => {
    state.caller = null;
    assert.equal((await call()).status, 401);
    state.caller = { kind: "agent", agent: { id: "a", organizationId: ORG_A } };
    assert.equal((await call()).status, 403);
    state.caller = owner("member");
    assert.equal((await call()).status, 403);
    assert.equal(state.restartCalls.length, 0);
    assert.equal(state.runCalls.length, 0);
  });

  test("an owner gets a new task, and it runs only after the response (after commit)", async () => {
    state.caller = owner();
    const response = await call();
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.equal(state.restartCalls[0].organizationId, ORG_A);
    assert.equal(body.restartedFrom, TASK);
    assert.equal(body.task.id, "new-task");
    assert.equal(body.execution.phase, "queued");
    assert.match(body.message, /new-task/);
    // Nothing ran inside the request's own transaction.
    assert.deepEqual(state.runCalls, []);
    assert.equal(pending.work.length, 1);
    await pending.work[0]();
    assert.deepEqual(state.runCalls, ["new-task"]);
  });

  test("a retransmission returns the existing task without dispatching again", async () => {
    state.caller = owner();
    state.restartResult = { ok: true, task: { id: "new-task" }, reused: true };
    const response = await call();
    assert.equal(response.status, 202);
    assert.equal((await response.json()).task.id, "new-task");
    assert.equal(pending.work.length, 0);
  });

  test("a refusal from the domain is reported and nothing runs", async () => {
    state.caller = owner();
    state.restartResult = { ok: false, error: "not_restartable" };
    const response = await call();
    assert.equal(response.status, 409);
    assert.equal((await response.json()).reason, "not_restartable");
    assert.equal(state.runCalls.length, 0);
    assert.equal(pending.work.length, 0, "nothing is scheduled to run");
  });

  test("an unexpected field is rejected", async () => {
    state.caller = owner();
    assert.equal(
      (await call({ reason: "again", organizationId: "other" })).status,
      400
    );
    assert.equal(state.restartCalls.length, 0);
  });
});
