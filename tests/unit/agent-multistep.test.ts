import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROUTE = readFileSync(
  join(process.cwd(), "app/(chat)/api/chat/route.ts"),
  "utf8"
);

type Tools = Record<
  string,
  { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }
>;

afterEach(() => vi.useRealTimers());

describe("the task plan is visible, structured and harmless", () => {
  it("summarizes progress and state from step statuses", async () => {
    const { summarizePlan } = await import("@/lib/ai/tools/task-plan");
    const step = (status: string) => ({ title: "s", status }) as never;
    expect(
      summarizePlan({ goal: "g", steps: [step("done"), step("pending")] })
    ).toEqual({ done: 1, total: 2, state: "in_progress" });
    expect(
      summarizePlan({ goal: "g", steps: [step("done"), step("skipped")] })
    ).toMatchObject({ state: "complete", done: 2 });
    expect(
      summarizePlan({
        goal: "g",
        steps: [step("done"), step("needs_approval")],
      }).state
    ).toBe("waiting_for_approval");
    expect(
      summarizePlan({
        goal: "g",
        steps: [step("failed"), step("needs_approval")],
      }).state
    ).toBe("attention");
  });

  it("keeps real execution ids, drops invented ones, normalizes statuses and caps at 12 steps", async () => {
    const { taskPlanInput } = await import("@/lib/ai/tools/task-plan");
    const ok = {
      goal: "Audit projects",
      steps: [
        {
          title: "List Vercel projects",
          status: "done",
          tool: "listVercelProjects",
          executionId: "exe_mx1thkim_d_myvuc7",
        },
      ],
    };
    expect(taskPlanInput.parse(ok).steps[0].executionId).toBe(
      "exe_mx1thkim_d_myvuc7"
    );
    const invented = taskPlanInput.parse({
      ...ok,
      steps: [{ ...ok.steps[0], executionId: "N/A" }],
    });
    expect(invented.steps[0]).not.toHaveProperty("executionId");
    expect(
      taskPlanInput
        .parse({
          goal: "g",
          steps: [
            { title: "a", status: "completed" },
            { name: "b", status: "in progress" },
            { title: "c", status: "weird" },
          ],
        })
        .steps.map((s) => s.status)
    ).toEqual(["done", "running", "pending"]);
    expect(
      taskPlanInput.parse({
        goal: "g g",
        steps: Array.from({ length: 13 }, () => ({
          title: "x y",
          status: "pending",
        })),
      }).steps
    ).toHaveLength(12);
    expect(() => taskPlanInput.parse({ goal: "g", steps: [] })).toThrow();
  });

  it("is a READ that the approval gate leaves alone, and it returns only what it was given", async () => {
    const { createTaskPlanTools } = await import("@/lib/ai/tools/task-plan");
    const { actionForTool, enforceApprovals } = await import(
      "@/lib/agent/permissions"
    );
    expect(actionForTool("showTaskProgress")).toBe("READ");
    const tools = createTaskPlanTools();
    expect(enforceApprovals(tools).tightened).toEqual([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await (tools as unknown as Tools).showTaskProgress.execute(
      { goal: "Check things", steps: [{ title: "Read A", status: "pending" }] },
      {}
    );
    expect(out).toMatchObject({
      ok: true,
      goal: "Check things",
      progress: { done: 0, total: 1 },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("is offered with the Agent tools and rendered as a progress card", () => {
    expect(ROUTE).toContain(
      "const taskPlanTools = agentAccessAuthorized ? createTaskPlanTools() : {};"
    );
    expect(ROUTE).toContain("...taskPlanTools,");
    const message = readFileSync(
      join(process.cwd(), "components/message.tsx"),
      "utf8"
    );
    expect(message).toContain('(type as string) === "tool-showTaskProgress"');
    expect(message).toContain("<TaskProgressCard");
  });
});

describe("multi-step runs: budget, workflow and approval continuation", () => {
  it("Agent runs get 16 steps, plain chat gets 8", () => {
    expect(ROUTE).toContain("const AGENT_STEP_LIMIT = 16;");
    expect(ROUTE).toContain("const PLAIN_CHAT_STEP_LIMIT = 8;");
    expect(ROUTE).toMatch(
      /const stepLimit = agentAccessAuthorized\s*\?\s*AGENT_STEP_LIMIT\s*:\s*PLAIN_CHAT_STEP_LIMIT;/
    );
    expect(ROUTE).toMatch(/stopWhen: \[\s*stepCountIs\(stepLimit\),/);
  });

  it("the prompt asks for plan, autonomous reads, approval through the tool and continuation", () => {
    expect(ROUTE).toContain(
      "call showTaskProgress first with every step 'pending'"
    );
    expect(ROUTE).toContain("run the reads yourself without asking");
    expect(ROUTE).toContain("never ask for approval in text");
    expect(ROUTE).toContain(
      "keep going after an approval from where you stopped"
    );
  });

  it("an approved write resumes the run automatically, a denied one does not", () => {
    const chat = readFileSync(
      join(process.cwd(), "components/chat.tsx"),
      "utf8"
    );
    const block = chat.slice(
      chat.indexOf("sendAutomaticallyWhen"),
      chat.indexOf("sendAutomaticallyWhen") + 600
    );
    expect(block).toContain('part.state === "approval-responded"');
    expect(block).toContain("?.approved === true");
  });
});

describe("safe retry", () => {
  it("classifies transient failures", async () => {
    const { isTransientFailure } = await import("@/lib/ai/execution-ledger");
    expect(isTransientFailure({ httpStatus: 503 })).toBe(true);
    expect(isTransientFailure({ httpStatus: 429 })).toBe(true);
    expect(isTransientFailure({ errorCode: "timeout" })).toBe(true);
    expect(isTransientFailure({ error: "fetch failed" })).toBe(true);
    expect(isTransientFailure({ httpStatus: 401 })).toBe(false);
    expect(isTransientFailure({ httpStatus: 404 })).toBe(false);
    expect(
      isTransientFailure({ errorCode: "permission_denied", error: "timeout" })
    ).toBe(false);
    expect(isTransientFailure({ error: "invalid input" })).toBe(false);
  });

  it("retries a read once after a 5xx, records 2 attempts and returns the second result", async () => {
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const ledger = createExecutionLedger({ log: () => undefined });
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: "Vercel refused the project list (503).",
        httpStatus: 503,
      })
      .mockResolvedValueOnce({ ok: true, projects: [] });
    const tools = ledger.wrapTools({
      listVercelProjects: { execute },
    } as never) as unknown as Tools;
    const out = await tools.listVercelProjects.execute(
      {},
      { toolCallId: "t1" }
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(out.ok).toBe(true);
    const [entry] = ledger.entries();
    expect(entry).toMatchObject({ status: "SUCCESS", attempts: 2 });
  });

  it("retries a read that threw a timeout; never retries auth failures", async () => {
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const ledger = createExecutionLedger({ log: () => undefined });
    const flaky = vi
      .fn()
      .mockRejectedValueOnce(new Error("The operation timed out"))
      .mockResolvedValueOnce({ files: [] });
    const denied = vi
      .fn()
      .mockResolvedValue({ error: "token rejected", httpStatus: 401 });
    const tools = ledger.wrapTools({
      listGoogleDriveFiles: { execute: flaky },
      listGitHubRepos: { execute: denied },
    } as never) as unknown as Tools;
    await tools.listGoogleDriveFiles.execute({}, { toolCallId: "a" });
    await tools.listGitHubRepos.execute({}, { toolCallId: "b" });
    expect(flaky).toHaveBeenCalledTimes(2);
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it("never repeats a write, even on a 503", async () => {
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const ledger = createExecutionLedger({ log: () => undefined });
    const send = vi.fn().mockResolvedValue({
      error: "Gmail request failed with status 503.",
      httpStatus: 503,
    });
    const boom = vi.fn().mockRejectedValue(new Error("fetch failed"));
    const tools = ledger.wrapTools({
      sendGmailMessage: { execute: send },
      createGitHubIssue: { execute: boom },
    } as never) as unknown as Tools;
    await tools.sendGmailMessage.execute({}, { toolCallId: "w1" });
    await expect(
      tools.createGitHubIssue.execute({}, { toolCallId: "w2" })
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(boom).toHaveBeenCalledTimes(1);
  });

  it("does not retry once the request was aborted", async () => {
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const ledger = createExecutionLedger({ log: () => undefined });
    const execute = vi
      .fn()
      .mockResolvedValue({ error: "upstream 503", httpStatus: 503 });
    const controller = new AbortController();
    controller.abort();
    const tools = ledger.wrapTools({
      listVercelProjects: { execute },
    } as never) as unknown as Tools;
    await tools.listVercelProjects.execute(
      {},
      { toolCallId: "t", abortSignal: controller.signal }
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
