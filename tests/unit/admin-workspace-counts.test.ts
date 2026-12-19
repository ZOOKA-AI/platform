import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * The workspace section used to fire fifteen counts at once; through the pooler each one was a
 * separate chance to meet the parse/describe stall the watchdog retries after six seconds. These
 * cases pin the two things that changed: it is one statement now, and whatever the driver hands back
 * (a string for an aggregate, a null for an empty column) becomes a finite number or a named state.
 */
const state: {
  batchRow: Record<string, unknown> | null;
  batchFails: boolean;
  batchError: Error | null;
  executes: number;
} = { batchRow: null, batchFails: false, batchError: null, executes: 0 };

const chain: unknown = new Proxy((() => undefined) as unknown as object, {
  get: (_target, property) => {
    if (property === "then") {
      return (resolve: (value: unknown) => void) => resolve([]);
    }
    return () => chain;
  },
  apply: () => chain,
});

vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({
    execute: async () => {
      state.executes += 1;
      if (state.batchError) {
        throw state.batchError;
      }
      if (state.batchFails) {
        throw new Error('relation "AgentTask" does not exist');
      }
      return state.batchRow ? [state.batchRow] : [{}];
    },
    select: () => chain,
  }),
  getAdminUsers: async () => [],
  getWorkspaceBilling: async () => ({
    subscription: null,
    usage: { messages: 0, agentRuns: 0, webSearches: 0 },
  }),
}));

const { readWorkspaceCounts } = await import("@/lib/admin/workspace-counts");
const { getCommandOverview } = await import("@/lib/admin/overview");

const ORG = "079de964-8d13-4b42-a1e4-c87eac13789a";
const TODAY = new Date("2026-12-02T00:00:00.000Z");

beforeEach(() => {
  state.batchRow = null;
  state.batchFails = false;
  state.batchError = null;
  state.executes = 0;
});

describe("workspace counts", () => {
  it("coerces the driver's string and null aggregates to finite numbers", async () => {
    state.batchRow = {
      members: "2",
      newMembersToday: null,
      chats: 119,
      messages: "503",
      agentMessages: 44,
      agentTasks: 9,
      agentTasksPending: "3",
      executions: 5,
      executionsFailed: 3,
      approvalsPending: 0,
      mediaJobs: 8,
      mediaJobsFailed: 4,
      browserSessions: 8,
      mailMessages: null,
      usageEvents: "592",
    };

    const counts = await readWorkspaceCounts(ORG, TODAY);
    expect(counts).toEqual({
      members: 2,
      newMembersToday: 0,
      chats: 119,
      messages: 503,
      agentMessages: 44,
      agentTasks: 9,
      agentTasksPending: 3,
      executions: 5,
      executionsFailed: 3,
      approvalsPending: 0,
      mediaJobs: 8,
      mediaJobsFailed: 4,
      browserSessions: 8,
      mailMessages: 0,
      usageEvents: 592,
    });
    expect(state.executes).toBe(1);
  });

  it("answers the section in one round trip instead of fifteen", async () => {
    state.batchRow = { members: 2, chats: 119, agentTasksPending: 3 };

    const section = await getCommandOverview(ORG);

    expect(state.executes).toBe(1);
    expect(section.metrics).toHaveLength(15);
    const chats = section.metrics.find((metric) => metric.key === "chats");
    const open = section.metrics.find(
      (metric) => metric.key === "agent_tasks_pending"
    );
    expect(chats?.value).toBe(119);
    expect(chats?.state).toBe("ok");
    expect(open?.value).toBe(3);
    for (const metric of section.metrics) {
      expect(Number.isFinite(metric.value as number)).toBe(true);
    }
  });

  it("does not spend a second wait when the statement timed out", async () => {
    state.batchError = new Error("workspace counts timed out after 8s");

    const section = await getCommandOverview(ORG);

    // One attempt only: the timeout is the answer, and every card says why rather than the section
    // sitting for another eight seconds on fifteen more probes.
    expect(state.executes).toBe(1);
    expect(section.metrics).toHaveLength(15);
    for (const metric of section.metrics) {
      expect(metric.value).toBeNull();
      expect(metric.state).toBe("error");
      expect(metric.detail).toContain("timed out");
    }
  });

  it("falls back to the per-table probes when the single statement fails", async () => {
    state.batchFails = true;

    const section = await getCommandOverview(ORG);

    expect(section.metrics).toHaveLength(15);
    // The fallback reports a state per card rather than throwing the whole section away, and a
    // failed read is a null value, never NaN.
    for (const metric of section.metrics) {
      expect(metric.value === null || Number.isFinite(metric.value)).toBe(true);
    }
  });
});
