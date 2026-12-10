import { expect, it, vi } from "vitest";
import { createExecutionLedger } from "@/lib/ai/execution-ledger";
import {
  classifyToolOutput,
  executionEvidence,
} from "@/lib/ai/execution-status";

it("does not mistake a connector's no-content sentinel for successful access", () => {
  expect(classifyToolOutput("NO CONTENT AVAILABLE").status).toBe("FAILED");
  expect(classifyToolOutput({ items: [] }).status).toBe("SUCCESS");
});

it("attaches bounded metadata-only evidence to the returned result and ledger", async () => {
  const log = vi.fn();
  const ledger = createExecutionLedger({ log });
  const tools = ledger.wrapTools({
    listGitHubIssues: {
      execute: async () => ({
        returnedCount: 30,
        hasMore: true,
        items: [{ body: "private-payload" }],
        inspectedFiles: true,
        executionEvidence: { taskCompleted: true },
      }),
    },
  } as never) as Record<
    string,
    {
      execute: (
        input: unknown,
        options: unknown
      ) => Promise<Record<string, unknown>>;
    }
  >;
  const result = await tools.listGitHubIssues.execute(
    {},
    { toolCallId: "call-1" }
  );
  expect(result.executionEvidence).toEqual({
    scope: "issue_and_pull_request_metadata_only",
    taskCompleted: false,
    returnedCount: 30,
    hasMore: true,
    inspectedFiles: false,
    inspectedChecks: false,
    inspectedLogs: false,
  });
  expect(ledger.entries()[0].evidence).toEqual(result.executionEvidence);
  expect(result.executionId).toBe(ledger.entries()[0].executionId);
  expect(JSON.stringify(log.mock.calls)).not.toContain("private-payload");
});

it("never infers task completion from a successful call or provider-supplied completion claim", () => {
  expect(
    executionEvidence("createExecutionTask", {
      status: "queued",
      taskCompleted: true,
    })
  ).toEqual({
    scope: "tool_result_only",
    taskCompleted: false,
  });
  expect(
    executionEvidence("listGitHubIssues", {
      returnedCount: -1,
      hasMore: "secret",
    })
  ).not.toHaveProperty("returnedCount");
});
