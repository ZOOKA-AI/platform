import { describe, expect, it } from "vitest";
import {
  commandExecutionState,
  describeCommandState,
} from "@/lib/agent/command-outcome";

describe("commandExecutionState", () => {
  it("reports a recorded task with no run attempt as queued, not done", () => {
    const value = commandExecutionState("t1", undefined);
    expect(value.phase).toBe("queued");
    expect(value.labelAr).toBe("اتسجّل");
  });

  it("treats a failed immediate run as failed and keeps the reason visible", () => {
    const value = commandExecutionState("t1", {
      ok: false,
      error: "run_unavailable",
    });
    expect(value.phase).toBe("failed");
    expect(value.reason).toBe("run_unavailable");
    expect(describeCommandState(value)).toContain("السبب:");
    expect(describeCommandState(value)).toContain("(run_unavailable)");
    expect(describeCommandState(value)).toContain("t1");
  });

  it("treats rejected and timed-out worker outcomes as failed", () => {
    expect(
      commandExecutionState("t1", {
        ok: false,
        status: "rejected",
        error: "task_has_no_tool",
      })
    ).toMatchObject({ phase: "failed", reason: "task_has_no_tool" });
    expect(
      commandExecutionState("t1", { ok: false, status: "timed_out" })
    ).toMatchObject({ phase: "failed", reason: "timed_out" });
    expect(
      commandExecutionState("t1", {
        ok: false,
        status: "blocked",
        error: "retry_limit_reached",
      })
    ).toMatchObject({ phase: "failed", reason: "retry_limit_reached" });
  });

  it("reports completed only with evidence", () => {
    const done = commandExecutionState("t1", {
      ok: true,
      status: "completed",
      executionId: "e1",
      summary: "Platform check: 12 probes",
      evidence: { reportId: "r1" },
    });
    expect(done).toMatchObject({
      phase: "completed",
      executionId: "e1",
      evidence: { reportId: "r1" },
    });
    expect(done.labelAr).toBe("اكتمل بالدليل");

    const bare = commandExecutionState("t1", {
      ok: true,
      status: "completed",
      evidence: null,
    });
    expect(bare).toMatchObject({
      phase: "failed",
      reason: "completed_without_evidence",
    });
  });

  it("reports a task held by another worker as running", () => {
    expect(
      commandExecutionState("t1", {
        ok: false,
        status: "rejected",
        error: "task_already_claimed",
      }).phase
    ).toBe("running");
    expect(
      commandExecutionState("t1", {
        ok: false,
        status: "rejected",
        error: "duplicate_execution",
      }).phase
    ).toBe("running");
  });

  it("reports pending approval separately", () => {
    expect(
      commandExecutionState("t1", { ok: false, status: "awaiting_approval" })
        .phase
    ).toBe("awaiting_approval");
  });

  it("explains an agent that cannot run the tool in plain Arabic and keeps the code", () => {
    const text = describeCommandState(
      commandExecutionState("t1", {
        ok: false,
        status: "rejected",
        error: "no_agent_with_tool",
      })
    );
    expect(text).toContain("فشل");
    expect(text).toContain("no_agent_with_tool");
    expect(text).toContain("مركز الوكلاء");
  });

  it("says plainly when only the immediate run failed and the task is still waiting", () => {
    const value = commandExecutionState(
      "t1",
      { ok: false, error: "emergency_stop" },
      "pending"
    );
    expect(value.phase).toBe("queued");
    expect(value.immediateRunFailed).toBe(true);
    const text = describeCommandState(value);
    expect(text).toContain("في الانتظار");
    expect(text).toContain("emergency_stop");
    expect(text).toContain("مفيش تقرير لسه");
  });

  it("agrees with a task that was closed as failed", () => {
    const value = commandExecutionState(
      "t1",
      { ok: false, error: "tool_not_assigned" },
      "failed"
    );
    expect(value).toMatchObject({
      phase: "failed",
      taskStatus: "failed",
      reason: "tool_not_assigned",
    });
  });

  it("shows a cancelled task as cancelled, not failed", () => {
    const value = commandExecutionState(
      "t1",
      { ok: false, status: "cancelled", error: "cancelled_during_execution" },
      "cancelled"
    );
    expect(value.phase).toBe("cancelled");
    expect(value.labelAr).toBe("اتلغت");
  });
});
