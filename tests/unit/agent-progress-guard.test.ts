import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_FORCED_STEPS,
  openPlanSteps,
  progressGuard,
} from "@/lib/ai/agent/progress-guard";

const focused = [
  "showTaskProgress",
  "listVercelProjects",
  "listGitHubRepos",
  "sendGmailMessage",
  "createExecutionTask",
];
const reads = ["listVercelProjects", "listGitHubRepos"];
const stopped = { activeTools: [], toolChoice: "none" };
const call = (toolName: string, output: unknown = { ok: true }) => ({
  toolCalls: [{ toolName }],
  toolResults: [{ toolName, output }],
});
const plan = (...statuses: string[]) =>
  call("showTaskProgress", { steps: statuses.map((status) => ({ status })) });

describe("bounded read continuation", () => {
  it("requires an initial tool without hiding the plan", () => {
    expect(progressGuard([], focused)).toEqual({ toolChoice: "required" });
  });
  it("requires a real read after a plan, excluding all writes", () => {
    expect(progressGuard([plan("pending", "pending")], focused)).toEqual({
      activeTools: reads,
      toolChoice: "required",
    });
  });
  it("continues after a successful read while allowing the model to update its plan", () => {
    const steps = [plan("pending", "pending"), call("listGitHubRepos")];
    expect(openPlanSteps(steps)).toBe(2);
    expect(progressGuard(steps, focused)).toEqual({
      activeTools: [...reads, "showTaskProgress"],
      toolChoice: "required",
    });
    expect(progressGuard([...steps, plan("done", "pending")], focused)).toEqual(
      { activeTools: reads, toolChoice: "required" }
    );
  });
  it("does not force continuation with no plan or a completed plan", () => {
    expect(progressGuard([call("listGitHubRepos")], focused)).toBeNull();
    expect(
      progressGuard([plan("done"), call("listGitHubRepos")], focused)
    ).toBeNull();
  });
  it.each(["failed", "blocked", "needs_approval", "awaiting_approval"])(
    "stops on %s even with other pending steps",
    (status) => {
      expect(progressGuard([plan(status, "pending")], focused)).toEqual(
        stopped
      );
      expect(
        progressGuard(
          [plan("pending"), call("listGitHubRepos", { status })],
          focused
        )
      ).toEqual(stopped);
    }
  );
  it.each([{ error: "provider failed" }, null, "NO CONTENT AVAILABLE"])(
    "does not force a retry after unsuccessful output %j",
    (output) => {
      expect(
        progressGuard(
          [plan("pending"), call("listGitHubRepos", output)],
          focused
        )
      ).toEqual(stopped);
    }
  );
  it("does not force another tool after a write, whether successful or queued", () => {
    expect(
      progressGuard([plan("pending"), call("sendGmailMessage")], focused)
    ).toEqual(stopped);
    expect(
      progressGuard(
        [plan("pending"), call("createExecutionTask", { status: "queued" })],
        focused
      )
    ).toEqual(stopped);
  });
  it("does not force past an unresolved approval call", () => {
    expect(
      progressGuard(
        [
          plan("pending"),
          { toolCalls: [{ toolName: "sendGmailMessage" }], toolResults: [] },
        ],
        focused
      )
    ).toEqual(stopped);
  });
  it("bounds consecutive reads as well as plan/read cycles", () => {
    const steps = [
      plan("pending"),
      ...Array.from({ length: MAX_FORCED_STEPS }, () =>
        call("listGitHubRepos")
      ),
    ];
    expect(progressGuard(steps, focused)).toEqual(stopped);
  });
  it("leaves a declared pending write to the normal approval flow rather than forcing reads forever", () => {
    const declaredWrite = call("showTaskProgress", {
      steps: [{ status: "pending", tool: "sendGmailMessage" }],
    });
    expect(progressGuard([declaredWrite], focused)).toBeNull();
  });
  it("matches each parallel call to its own result, not just the tool name", () => {
    const parallel = {
      toolCalls: [
        { toolName: "listGitHubRepos", toolCallId: "first" },
        { toolName: "listGitHubRepos", toolCallId: "second" },
      ],
      toolResults: [
        {
          toolName: "listGitHubRepos",
          toolCallId: "first",
          output: { ok: true },
        },
      ],
    };
    expect(progressGuard([plan("pending"), parallel], focused)).toEqual(
      stopped
    );
    expect(
      progressGuard(
        [
          plan("pending"),
          {
            ...parallel,
            toolResults: [
              ...parallel.toolResults,
              {
                toolName: "listGitHubRepos",
                toolCallId: "second",
                output: { ok: true },
              },
            ],
          },
        ],
        focused
      )
    ).toMatchObject({ toolChoice: "required" });
  });
  it("never forces a write-only or empty set", () => {
    expect(progressGuard([], ["showTaskProgress"])).toBeNull();
    expect(progressGuard([plan("pending")], ["sendGmailMessage"])).toBeNull();
  });
  it("keeps the existing outer step cap and uses the actual registered tool set", () => {
    const route = readFileSync(
      join(process.cwd(), "app/(chat)/api/chat/route.ts"),
      "utf8"
    );
    expect(route).toContain("focusedToolNames !== null || steps.length > 0");
    expect(route).toMatch(
      /progressGuard\(\s*steps,\s*activeToolNames,\s*turnText\s*\)/
    );
    expect(route).toMatch(
      /const stepLimit = agentAccessAuthorized\s*\?\s*AGENT_STEP_LIMIT\s*:\s*PLAIN_CHAT_STEP_LIMIT;/
    );
    expect(route).toMatch(/stopWhen: \[\s*stepCountIs\(stepLimit\),/);
  });
});

describe("single private draft continuation", () => {
  const request = "أنشئ مستندًا خاصًا واحدًا ثم عدّله واقرأه. لا تنشئ مستندًا بديلًا";
  const allowed = [
    ...focused,
    "createDocument",
    "updateDocument",
    "readDocument",
  ];
  const save = call("createDocument", { id: "one", persisted: true });
  const update = call("updateDocument", { id: "one", persisted: true });
  it("offers only the requested edit, then the read, with neither forced", () => {
    expect(progressGuard([save], allowed, request)).toEqual({
      activeTools: ["updateDocument"],
      toolChoice: "auto",
    });
    expect(progressGuard([save, update], allowed, request)).toEqual({
      activeTools: ["readDocument"],
      toolChoice: "auto",
    });
    expect(
      progressGuard([save, update, call("readDocument")], allowed, request)
    ).toEqual(stopped);
  });
  it("does not override a user exclusion or an edit ban", () => {
    expect(progressGuard([save], focused, request)).toEqual(stopped);
    expect(
      progressGuard([save], [...focused, "readDocument"], request)
    ).toEqual(stopped);
    expect(
      progressGuard([save], allowed, "أنشئ مستندًا واحدًا ولا تعدّله")
    ).toEqual({
      activeTools: ["readDocument"],
      toolChoice: "auto",
    });
  });
  it("preserves stop conditions for missing saves, mixed calls, awaiting approval and failures", () => {
    for (const steps of [
      [call("createDocument", { id: "one" })],
      [call("createDocument", { persisted: true, error: "failed" })],
      [
        call("createDocument", {
          persisted: true,
          status: "awaiting_approval",
        }),
      ],
      [plan("blocked"), save],
      [
        {
          toolCalls: [...save.toolCalls, ...update.toolCalls],
          toolResults: [...save.toolResults, ...update.toolResults],
        },
      ],
      [
        ...Array.from({ length: MAX_FORCED_STEPS }, () =>
          call("listGitHubRepos")
        ),
        save,
      ],
    ]) {
      expect(progressGuard(steps, allowed, request)).toEqual(stopped);
    }
    expect(progressGuard([save], allowed, "Run an audit")).toEqual(stopped);
  });
});

it("permits only a read after a verified edit of an existing document", () => {
  const request =
    "Update the existing document, then read it. Do not create a new document.";
  const allowed = ["updateDocument", "readDocument", "sendGmailMessage"];
  const persisted = call("updateDocument", { id: "existing", persisted: true });
  expect(progressGuard([plan("pending")], allowed, request)).toBeNull();
  expect(progressGuard([persisted], allowed, request)).toEqual({
    activeTools: ["readDocument"],
    toolChoice: "auto",
  });
  expect(progressGuard([persisted], ["updateDocument"], request)).toEqual(
    stopped
  );
  expect(
    progressGuard(
      [call("updateDocument", { persisted: false })],
      allowed,
      request
    )
  ).toEqual(stopped);
  expect(
    progressGuard(
      [call("updateDocument", { error: "read failed" })],
      allowed,
      request
    )
  ).toEqual(stopped);
  expect(
    progressGuard(
      [call("createDocument", { persisted: true })],
      allowed,
      request
    )
  ).toEqual(stopped);
});
