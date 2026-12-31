import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cancelled: false,
  cancelOnRead: false,
  sessionMissing: false,
  getSession: vi.fn(),
  read: vi.fn(),
  close: vi.fn(),
  createSession: vi.fn(),
  appendEvent: vi.fn(),
  controlSession: vi.fn(),
}));
vi.mock("@/lib/agents/command-center", () => ({
  latestApprovalStatus: async () => "approved",
  requestApproval: vi.fn(),
}));
vi.mock("@/lib/browser/runtime", () => ({
  browserRuntime: () => ({ read: state.read, close: state.close }),
}));
vi.mock("@/lib/browser/sessions", () => ({
  createSession: state.createSession,
  controlSession: state.controlSession,
  getSession: state.getSession,
  appendEvent: state.appendEvent,
  listEvents: async () => [],
  recordEvidence: vi.fn(),
  agentMayAct: () => ({ ok: true }),
}));

import { browserTaskRun } from "@/lib/agents/worker-tools/browser-task";
import { bindIntegrationActor } from "@/lib/integrations/db-phase";

const ORG = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const SESSION = "cccccccc-1111-4111-8111-111111111111";
const actor = { organizationId: ORG, userId: A };
const session = {
  id: SESSION,
  ownerId: A,
  organizationId: ORG,
  status: "running",
};
const runDb = bindIntegrationActor(actor, async (work) => {
  if (state.cancelled) {
    throw new Error("task_not_active");
  }
  return work();
});
const run = () =>
  browserTaskRun.run({
    organizationId: ORG,
    agentId: "worker",
    actor,
    runDb,
    taskId: "task",
    payload: {
      startUrl: "https://synthetic.invalid/",
      steps: [{ action: "read" }],
    },
    signal: new AbortController().signal,
    fetchImpl: vi.fn(async () => {
      throw new Error("unexpected_provider_io");
    }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  state.cancelled = false;
  state.cancelOnRead = false;
  state.sessionMissing = false;
  state.createSession.mockResolvedValue(session);
  state.getSession.mockImplementation(async () =>
    state.sessionMissing ? null : session
  );
  state.controlSession.mockImplementation(
    async (input: { runDb: typeof runDb }) =>
      input.runDb(async () => ({ session }))
  );
  state.close.mockResolvedValue(undefined);
  state.read.mockImplementation(async () => {
    if (state.cancelOnRead) {
      state.cancelled = true;
    }
    return { ok: true, url: "https://synthetic.invalid/", text: "synthetic" };
  });
});

describe("personal browser worker ownership and cleanup", () => {
  it("passes the stored full owner through session and event calls", async () => {
    expect((await run()).ok).toBe(true);
    expect(state.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, ownerId: A })
    );
    expect(state.getSession).toHaveBeenCalledWith(ORG, SESSION, A);
    expect(state.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        ownerId: A,
        sessionId: SESSION,
      })
    );
    expect(state.read).toHaveBeenCalledTimes(2);
  });

  it("does not read a disappeared session, including the final page summary", async () => {
    state.sessionMissing = true;
    expect(await run()).toMatchObject({ ok: false, error: "session_missing" });
    expect(state.read).not.toHaveBeenCalled();
  });

  it("closes its created runtime after cancellation refuses all database phases", async () => {
    state.cancelOnRead = true;
    await expect(run()).rejects.toThrow("task_not_active");
    expect(state.read).toHaveBeenCalledTimes(1);
    expect(state.close).toHaveBeenCalledExactlyOnceWith(SESSION);
  });
});
