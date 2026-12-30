import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/agents/scheduler/route";
import { projectRuns } from "@/lib/agents/scheduler-log";

vi.mock("server-only", () => ({}));

const ERROR_TEXT = "provider-error-detail-that-must-not-be-logged";
const ORGANIZATION_ID = "00000000-0000-4000-8000-000000000001";
const TASK_ID = "00000000-0000-4000-8000-000000000002";
const RECOVERY_ID = "00000000-0000-4000-8000-000000000003";
const CRON_TEST_TOKEN = "test-only-cron-secret-value";

const {
  checkStaleApprovals,
  checkStuckTasks,
  enqueueDailyEvolution,
  evolutionWorkspaces,
  findPreviousPendingEvolution,
  runOwnedTask,
  runScheduler,
} = vi.hoisted(() => ({
  checkStaleApprovals: vi.fn(),
  checkStuckTasks: vi.fn(),
  enqueueDailyEvolution: vi.fn(),
  evolutionWorkspaces: vi.fn(),
  findPreviousPendingEvolution: vi.fn(),
  runOwnedTask: vi.fn(),
  runScheduler: vi.fn(),
}));

vi.mock("@/lib/agents/run-owned-task", () => ({ runOwnedTask }));
vi.mock("@/lib/evolution/daily-trigger", () => ({
  enqueueDailyEvolution,
  evolutionWorkspaces,
  findPreviousPendingEvolution,
}));
// The stuck-task owner alert has its own tests; here it must not add log lines.
vi.mock("@/lib/ops/owner-alerts", () => ({
  checkStaleApprovals,
  checkStuckTasks,
}));
vi.mock("@/lib/agents/scheduler", () => ({
  runScheduler,
  schedulerConfig: () => ({ batchSize: 5 }),
}));

function cronRequest() {
  return new Request("https://app.example.test/api/agents/scheduler", {
    headers: { authorization: `Bearer ${CRON_TEST_TOKEN}` },
  });
}

let logs: string[];

beforeEach(() => {
  vi.resetAllMocks();
  logs = [];
  vi.spyOn(console, "info").mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
  vi.stubEnv("CRON_SECRET", CRON_TEST_TOKEN);
  evolutionWorkspaces.mockReturnValue([ORGANIZATION_ID]);
  enqueueDailyEvolution.mockResolvedValue([]);
  findPreviousPendingEvolution.mockResolvedValue([]);
  checkStaleApprovals.mockResolvedValue({ status: "ok", count: 0 });
  checkStuckTasks.mockResolvedValue(0);
  runScheduler.mockResolvedValue({ ran: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("scheduler run log", () => {
  it("keeps allowlisted worker statuses and uses fixed codes for unstructured input", () => {
    expect(
      projectRuns([
        { taskId: TASK_ID, status: "timed_out", error: "timeout" },
        {
          taskId: RECOVERY_ID,
          status: "awaiting_approval",
          error: "approval_required",
        },
        { taskId: ERROR_TEXT, status: "unexpected", error: ERROR_TEXT },
      ])
    ).toEqual([
      { taskId: TASK_ID, status: "timed_out", error: "timeout" },
      {
        taskId: RECOVERY_ID,
        status: "awaiting_approval",
        error: "approval_required",
      },
      { taskId: null, status: "unknown", error: "run_failed" },
    ]);
  });

  it("records rejected and thrown worker outcomes without the exception text", async () => {
    enqueueDailyEvolution.mockResolvedValue([
      { organizationId: ORGANIZATION_ID, status: "queued", taskId: TASK_ID },
    ]);
    findPreviousPendingEvolution.mockResolvedValue([
      {
        organizationId: ORGANIZATION_ID,
        status: "pending_recovery",
        taskId: RECOVERY_ID,
      },
    ]);
    runOwnedTask
      .mockResolvedValueOnce({
        ok: false,
        taskId: TASK_ID,
        status: "rejected",
        error: "emergency_stop",
      })
      .mockRejectedValueOnce(new Error(ERROR_TEXT));

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(runOwnedTask).toHaveBeenNthCalledWith(1, ORGANIZATION_ID, TASK_ID);
    expect(runOwnedTask).toHaveBeenNthCalledWith(
      2,
      ORGANIZATION_ID,
      RECOVERY_ID
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain(ERROR_TEXT);
    expect(JSON.parse(logs[0])).toMatchObject({
      msg: "scheduler.run",
      outcome: "ok",
      recovered: 1,
      platformPass: true,
      runs: [
        { taskId: TASK_ID, status: "rejected", error: "emergency_stop" },
        { taskId: RECOVERY_ID, status: "failed", error: "run_failed" },
      ],
    });
  });

  it("logs a fixed code when the scheduler itself throws", async () => {
    runScheduler.mockRejectedValue(new Error(ERROR_TEXT));

    const response = await GET(cronRequest());

    expect(response.status).toBe(500);
    expect(runScheduler).toHaveBeenCalledOnce();
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain(ERROR_TEXT);
    expect(JSON.parse(logs[0])).toEqual({
      msg: "scheduler.run",
      outcome: "error",
      error: "scheduler_failed",
      phase: "queue_pass",
    });
  });

  it("reports unverified approval monitoring without failing unrelated work", async () => {
    checkStaleApprovals.mockResolvedValue({ status: "failed", count: null });
    const response = await GET(cronRequest());
    expect(response.status).toBe(200);
    expect(runScheduler).toHaveBeenCalledOnce();
    expect(JSON.parse(logs[0])).toMatchObject({
      approvalCheck: { status: "failed", count: null },
    });
  });

  it("reports a stuck-task alert failure without failing the scheduler pass", async () => {
    checkStuckTasks.mockRejectedValue(new Error(ERROR_TEXT));

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(runScheduler).toHaveBeenCalledOnce();
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain(ERROR_TEXT);
    expect(JSON.parse(logs[0])).toMatchObject({
      msg: "scheduler.run",
      outcome: "ok",
      stuckCheck: "failed",
    });
  });
});

for (const [phase, fail] of [
  ["enqueue_evolution", enqueueDailyEvolution],
  ["recover_evolution", findPreviousPendingEvolution],
] as const) {
  it(`identifies ${phase} failures without logging exception details`, async () => {
    fail.mockRejectedValueOnce(new Error(ERROR_TEXT));
    const response = await GET(cronRequest());
    expect(response.status).toBe(500);
    expect(runScheduler).not.toHaveBeenCalled();
    expect(JSON.parse(logs[0])).toEqual({
      msg: "scheduler.run",
      outcome: "error",
      error: "scheduler_failed",
      phase,
    });
    expect(logs[0]).not.toContain(ERROR_TEXT);
  });
}
