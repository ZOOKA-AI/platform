import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";

/**
 * Two separate questions were answered by one throttled function:
 *   "is this connector usable" (a badge, one row per provider per 10 minutes)
 *   "what did the agent actually run" (every call)
 * The badge throttle is why production held 55 tool successes against 237 agent runs. The
 * execution log below is per call and keyed by execution id, so a retry is not a second execution.
 */

const appendAudit = vi.fn(async (_input: Record<string, unknown>) => undefined);
vi.mock("@/lib/integrations/catalog", () => ({ appendAudit }));

beforeEach(() => appendAudit.mockClear());

test("writes one row per call and drops a replayed execution id", async () => {
  const { recordToolExecution, TOOL_EXECUTED_ACTION } = await import(
    "@/lib/integrations/executable"
  );
  const base = {
    workspaceId: "ws-1",
    providerId: "github",
    userId: "u-1",
    tool: "listGitHubRepos",
    executionId: "exe_test_1",
    status: "SUCCESS",
    durationMs: 450,
    approved: false,
    attempts: 1,
  };
  assert.equal(await recordToolExecution(base), true);
  assert.equal(
    await recordToolExecution(base),
    false,
    "a replayed id must not be written twice"
  );
  assert.equal(appendAudit.mock.calls.length, 1);
  const arg = appendAudit.mock.calls[0][0] as unknown as {
    action: string;
    detail: { tool: string; executionId: string };
  };
  assert.equal(arg.action, TOOL_EXECUTED_ACTION);
  assert.equal(arg.detail.executionId, "exe_test_1");
});

test("records a failed call too, with its code", async () => {
  const { recordToolExecution } = await import("@/lib/integrations/executable");
  await recordToolExecution({
    workspaceId: "ws-1",
    providerId: null,
    tool: "exportDocument",
    executionId: "exe_test_fail",
    status: "FAILED",
    errorCode: "tool_threw",
  });
  const arg = appendAudit.mock.calls.at(-1)?.[0] as unknown as {
    providerId: string;
    detail: { status: string; errorCode: string };
  };
  assert.equal(
    arg.providerId,
    "internal",
    "a tool with no provider is still recorded"
  );
  assert.equal(arg.detail.status, "FAILED");
  assert.equal(arg.detail.errorCode, "tool_threw");
});

test("a write failure never throws into the tool call", async () => {
  const { recordToolExecution } = await import("@/lib/integrations/executable");
  appendAudit.mockRejectedValueOnce(new Error("db down"));
  assert.equal(
    await recordToolExecution({
      workspaceId: "ws-1",
      providerId: "vercel",
      tool: "listVercelProjects",
      executionId: "exe_test_dbdown",
      status: "SUCCESS",
    }),
    false
  );
});
