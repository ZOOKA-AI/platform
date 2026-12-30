import assert from "node:assert/strict";
import { describe, expect, test, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";
import { requireTestMethod } from "./require-test-fixture";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));

import {
  regularPrompt,
  systemPrompt,
  toolRequestsPrompt,
} from "@/lib/ai/prompts";
import { createCommanderTools } from "@/lib/ai/tools/commander";

/**
 * The bridge's contract, checked without a database.
 *
 * What matters here is not that a task can be created, but that the toolset
 * gives the model no way to claim work happened: no completion tool exists, and
 * every reply carries the database's own status.
 */

const created: unknown[] = [];
const rows: Record<string, unknown>[] = [];

vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async (
    _organizationId: string,
    work: () => Promise<unknown>
  ) => work(),
}));

vi.mock("@/lib/agents/executor-liveness", () => ({
  liveExecutorCount: async () => 1,
}));
vi.mock("@/lib/agents/worker", () => ({
  executionReport: async (_organizationId: string, taskId: string) => ({
    tool: "github_repo_inspect",
    attempt: 1,
    status: rows.some((r) => r.id === taskId) ? "succeeded" : "failed",
    evidenceRef: `execution:test-${taskId}`,
    resultSummary: "ok",
    error: null,
  }),
}));

vi.mock("@/lib/agents/command-center", () => ({
  createTask: async (input: Record<string, unknown>) => {
    created.push(input);
    const task = {
      id: "0b7f0c74-7f1e-4a0e-9c1a-6d0a1f3c9e21",
      status: "pending",
      approvalRequired: Boolean(input.approvalRequired),
      ...input,
    };
    rows.push(task);
    return task;
  },
  getTask: async (input: { organizationId: string; taskId: string }) => {
    const row = rows.find((r) => r.id === input.taskId);
    return row && row.organizationId === input.organizationId ? row : null;
  },
  listTasks: async () => rows,
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-1111-4111-8111-111111111111";
const tools = (canManage = true) =>
  createCommanderTools({
    organizationId: ORG,
    userId: USER,
    canManage,
  });

describe("the bridge offers no way to fake completion", () => {
  test("the toolset has exactly three tools, none of which writes a result", () => {
    assert.deepEqual(Object.keys(tools()).sort(), [
      "createExecutionTask",
      "getExecutionStatus",
      "listExecutionTasks",
    ]);
    const names = Object.keys(tools()).join(" ");
    assert.doesNotMatch(names, /complete|report|approve|reject|decide|finish/i);
  });

  test("creating a task returns pending and says so in words", async () => {
    const result = (await requireTestMethod(
      tools().createExecutionTask,
      "execute"
    )(
      {
        title: "Run the test suite",
        instruction: "Run the full suite and report failures",
      },
      { toolCallId: "c1", messages: [] } as never
    )) as Record<string, unknown>;

    assert.equal(result.ok, true);
    assert.equal(result.status, "pending");
    assert.match(String(result.note), /No agent has run it yet/);
    const last = created.at(-1) as {
      organizationId: string;
      createdBy: string;
      actorUserId?: string;
    };
    assert.equal(last.organizationId, ORG, "the tenant comes from the session");
    assert.equal(last.createdBy, `user:${USER.slice(0, 8)}`);
    assert.equal(last.actorUserId, USER);
  });

  test("transfers only the server closure's admitted Agent run and full actor", async () => {
    const proof = "bbbbbbbb-1111-4111-8111-111111111111";
    const trusted = createCommanderTools({
      organizationId: ORG,
      userId: USER,
      canManage: true,
      agentAccessAuthorized: true,
      agentUsageReservationId: proof,
    });
    await requireTestValue(trusted.createExecutionTask.execute)(
      {
        title: "Inspect my account",
        instruction: "Inspect my connected GitHub repository",
        payload: { tool: "github_repo_inspect", repo: "zooka-ai/platform" },
        actorUserId: "forged-user",
        agentUsageReservationId: "forged-proof",
      } as never,
      { toolCallId: "trusted-proof", messages: [] } as never
    );
    expect(created.at(-1)).toMatchObject({
      organizationId: ORG,
      actorUserId: USER,
      agentUsageReservationId: proof,
    });
  });

  test.each([undefined, false])(
    "Chat cannot queue personal tasks without trusted Agent mode (%s)",
    async (agentAccessAuthorized) => {
      const before = created.length;
      const chat = createCommanderTools({
        organizationId: ORG,
        userId: USER,
        canManage: true,
        agentAccessAuthorized,
        // A reservation alone must not imply that Agent mode is active.
        agentUsageReservationId: "bbbbbbbb-1111-4111-8111-111111111111",
      });
      const result = await requireTestValue(chat.createExecutionTask.execute)(
        {
          title: "Read my connector",
          instruction: "Read the connected account in the background",
          payload: {
            tool: "connector_read",
            providerId: "github",
            operationId: "list_repositories",
          },
          agentAccessAuthorized: true,
        } as never,
        { toolCallId: "plain-chat", messages: [] } as never
      );
      expect(result).toMatchObject({ ok: false, code: "agent_mode_required" });
      expect(created).toHaveLength(before);
    }
  );

  test("a gated task is described as gated, not as done", async () => {
    const result = (await requireTestMethod(
      tools().createExecutionTask,
      "execute"
    )(
      {
        title: "Deploy to production",
        instruction: "Deploy the current build to production",
        approvalRequired: true,
      },
      { toolCallId: "c2", messages: [] } as never
    )) as Record<string, unknown>;
    assert.match(
      String(result.note),
      /will not run until an owner or admin approves/
    );
  });

  test("a member cannot queue work, and is told why", async () => {
    const before = created.length;
    const result = (await requireTestMethod(
      tools(false).createExecutionTask,
      "execute"
    )(
      {
        title: "Delete the database",
        instruction: "Drop every table in production",
      },
      { toolCallId: "c3", messages: [] } as never
    )) as Record<string, unknown>;
    assert.equal(result.ok, false);
    assert.match(String(result.error), /owner or an admin/);
    assert.equal(created.length, before, "nothing was queued");
  });

  test("reading a missing task refuses to invent a status", async () => {
    const result = (await requireTestMethod(
      tools().getExecutionStatus,
      "execute"
    )({ taskId: "99999999-9999-4999-8999-999999999999" }, {
      toolCallId: "c4",
      messages: [],
    } as never)) as Record<string, unknown>;
    assert.equal(result.ok, false);
    assert.match(String(result.error), /cannot find it/);
  });

  test("reading a queued task says plainly that it is not completed", async () => {
    const create = (await requireTestMethod(
      tools().createExecutionTask,
      "execute"
    )(
      { title: "Check the logs", instruction: "Read the last deployment logs" },
      { toolCallId: "c5", messages: [] } as never
    )) as Record<string, unknown>;
    const status = (await requireTestMethod(
      tools().getExecutionStatus,
      "execute"
    )({ taskId: create.taskId as string }, {
      toolCallId: "c6",
      messages: [],
    } as never)) as Record<string, unknown>;
    assert.equal(status.status, "pending");
    assert.match(String(status.completion), /^Not completed/);
  });
});

describe("concise agent interaction contract", () => {
  const chatPrompt = systemPrompt({
    selectedChatModel: "openai/gpt-4.1-mini",
    requestHints: {
      latitude: undefined,
      longitude: undefined,
      city: undefined,
      country: undefined,
    },
  });

  test("requires verified task state and preserves approval decisions", () => {
    expect(chatPrompt).toContain("use getExecutionStatus if available");
    expect(chatPrompt).toContain("the state is unverified");
    expect(chatPrompt).toContain(
      "a successful list call is not a recorded approval"
    );
    expect(chatPrompt).toContain(
      "Never infer approval from chat text or bypass an approval gate"
    );
    expect(chatPrompt).toContain("one precise next action");
  });

  test("directs credential setup to the secure page without promising secret access", () => {
    expect(chatPrompt).toContain("do not echo it or copy it into a task");
    expect(chatPrompt).toContain("/workspace/security");
    expect(chatPrompt).toContain("never promise access to raw secrets");
  });

  test("a pasted ZOOKA MCP key is rotated in Settings, never stored in the secrets vault (#557)", () => {
    expect(toolRequestsPrompt).toContain("/settings/mcp");
    expect(toolRequestsPrompt).toContain(
      "never store it as a workspace secret"
    );
  });

  test("the tool-less WhatsApp prompt carries no tool names or admin paths", () => {
    expect(regularPrompt).not.toContain("getExecutionStatus");
    expect(regularPrompt).not.toContain("/workspace/security");
    expect(chatPrompt).toContain(toolRequestsPrompt);
  });

  test("queue guidance does not encourage unsupported or duplicate work", () => {
    const description = tools().createExecutionTask.description;
    // Still offered for any request to get something done (no feature loss), with the direct tool preferred.
    expect(description).toContain(
      "whenever the user asks for something to be done"
    );
    expect(description).toContain("prefer the direct tool");
    expect(description).toContain(
      "getExecutionStatus instead of creating a duplicate"
    );
    expect(description).toContain("Never include a raw credential");
  });
});
