import assert from "node:assert/strict";
import { consumeStream, createUIMessageStream, type UIMessage } from "ai";
import { test } from "vitest";
import {
  hasApprovedGoogleDriveCall,
  hasPendingToolApproval,
  hasUnverifiedApprovedGoogleDriveCall,
  isAgentAccessAuthorized,
} from "@/lib/ai/agent-access";
import { agentModeErrorResponse } from "@/lib/ai/agent-mode-errors";
import { agentPresets, resolvePresetModelId } from "@/lib/ai/agent-presets";
import { chatModels, modelSupportsTools } from "@/lib/ai/models";

test("Agent presets only name configured models that support tools", () => {
  for (const preset of agentPresets) {
    assert.ok(preset.modelIds.length > 0);
    for (const id of preset.modelIds) {
      assert.ok(
        chatModels.some((model) => model.id === id),
        id
      );
      assert.equal(modelSupportsTools(id), true, id);
    }
    assert.ok(preset.prompt.ar.length > 0);
    assert.ok(preset.prompt.en.length > 0);
  }
});

test("A preset resolves to a servable model, never to a refused one", () => {
  // Production 2026-12-03: the gateway refuses claude-haiku-4.5, and two presets named ids the
  // gateway no longer publishes, so pressing them failed or silently rerouted.
  const refused = new Set([
    "anthropic/claude-haiku-4.5",
    "xai/grok-4.1-fast-non-reasoning",
    "google/gemini-3-pro-preview",
  ]);
  for (const preset of agentPresets) {
    const resolved = resolvePresetModelId(preset, refused);
    assert.ok(resolved, preset.id);
    assert.equal(refused.has(resolved), false);
    assert.equal(modelSupportsTools(resolved), true);
  }
});

test("A preset with nothing servable resolves to null so it can be hidden", () => {
  const all = new Set(agentPresets[0].modelIds);
  assert.equal(resolvePresetModelId(agentPresets[0], all), null);
});

test("Google Drive approval parts are detected and denied outside Agent mode", () => {
  const messages = [
    {
      role: "assistant",
      parts: [
        {
          type: "tool-readGoogleDriveFile",
          state: "approval-responded",
          approval: { id: "approval-1", approved: true },
        },
      ],
    },
  ];

  assert.equal(hasApprovedGoogleDriveCall(messages), true);
  assert.equal(hasPendingToolApproval(messages), false);
  assert.equal(
    hasApprovedGoogleDriveCall([{ parts: [{ type: "text" }] }]),
    false
  );
  assert.equal(
    isAgentAccessAuthorized({
      agentMode: false,
      supportsTools: true,
      monthlyAgentRuns: 500,
      agentRunsUsed: 0,
      quotaAllowed: true,
    }),
    false
  );
});

test("Google Drive approval continuations must match a persisted request", () => {
  const pending = {
    id: "assistant-1",
    role: "assistant",
    parts: [
      {
        type: "tool-readGoogleDriveFile",
        toolCallId: "tool-1",
        state: "approval-requested",
        input: { fileId: "file-123456789" },
        approval: { id: "approval-1" },
      },
    ],
  };
  const approved = {
    ...pending,
    parts: [
      {
        ...pending.parts[0],
        state: "approval-responded",
        approval: { id: "approval-1", approved: true },
      },
    ],
  };

  assert.equal(
    hasUnverifiedApprovedGoogleDriveCall([approved], [pending]),
    false
  );
  assert.equal(hasUnverifiedApprovedGoogleDriveCall([approved], []), true);
  assert.equal(
    hasUnverifiedApprovedGoogleDriveCall(
      [
        {
          ...approved,
          parts: [
            {
              ...approved.parts[0],
              input: { fileId: "other-file-123456" },
            },
          ],
        },
      ],
      [pending]
    ),
    true
  );
});

test("pending tool approvals defer the single Agent run charge", () => {
  assert.equal(
    hasPendingToolApproval([
      {
        id: "assistant-generated",
        role: "assistant",
        parts: [{ type: "tool-getWeather", state: "approval-requested" }],
      },
    ]),
    true
  );
  assert.equal(
    hasPendingToolApproval([
      {
        role: "assistant",
        parts: [{ type: "tool-getWeather", state: "approval-responded" }],
      },
    ]),
    false
  );
  assert.equal(
    hasPendingToolApproval(
      [
        {
          id: "assistant-client",
          parts: [{ type: "tool-getWeather", state: "approval-requested" }],
        },
      ],
      new Set(["assistant-client"])
    ),
    false
  );
});

test("an SDK continuation defers the run charge for a new approval in the same assistant row", async () => {
  const previous: UIMessage = {
    id: "assistant-1",
    role: "assistant",
    parts: [
      {
        type: "tool-createWorkspaceProject",
        state: "approval-responded",
        toolCallId: "first",
        input: { name: "one" },
        approval: { id: "decision-1", approved: true },
      },
    ],
  };
  const ids = new Set([previous.id]);
  const completed: UIMessage[] = [];
  const stream = createUIMessageStream<UIMessage>({
    originalMessages: [previous],
    execute({ writer }) {
      writer.write({ type: "start" });
      writer.write({
        type: "tool-output-available",
        toolCallId: "first",
        output: { id: "one" },
      });
      writer.write({
        type: "tool-input-available",
        toolName: "createWorkspaceProject",
        toolCallId: "second",
        input: { name: "two" },
      });
      writer.write({
        type: "tool-approval-request",
        toolCallId: "second",
        approvalId: "decision-2",
      });
      writer.write({ type: "finish" });
    },
    onFinish({ messages }) {
      completed.push(...messages);
    },
  });
  await consumeStream({ stream });
  assert.equal(completed.length, 1);
  assert.equal(completed[0].id, previous.id);
  assert.equal(hasPendingToolApproval(completed, ids, previous), true);
  // A pending decision already present on entry must not defer another run.
  assert.equal(hasPendingToolApproval(completed, ids, completed[0]), false);
  assert.equal(hasPendingToolApproval([previous], ids, previous), false);
  for (const other of [
    { ...previous, id: "other-assistant" },
    { ...previous, role: "user" },
  ]) {
    assert.equal(hasPendingToolApproval(completed, ids, other), false);
  }
  // Push suppression still checks all pending decisions, including old ones.
  assert.equal(hasPendingToolApproval(completed), true);
});

test("Agent tools require a supported model, paid quota, and remaining usage", () => {
  const access = {
    agentMode: true,
    supportsTools: true,
    monthlyAgentRuns: 500,
    agentRunsUsed: 0,
    quotaAllowed: true,
  };

  assert.equal(isAgentAccessAuthorized(access), true);
  assert.equal(
    isAgentAccessAuthorized({ ...access, monthlyAgentRuns: 0 }),
    false
  );
  assert.equal(
    isAgentAccessAuthorized({ ...access, agentRunsUsed: 500 }),
    false
  );
  assert.equal(
    isAgentAccessAuthorized({ ...access, quotaAllowed: false }),
    false
  );
  assert.equal(
    isAgentAccessAuthorized({ ...access, supportsTools: false }),
    false
  );
});

test("Agent errors keep the response envelope expected by chat clients", async () => {
  const cases = [
    { key: "unsupported_model", status: 400, code: "bad_request:api" },
    { key: "paid_model_required", status: 403, code: "forbidden:chat" },
    { key: "plan_required", status: 403, code: "forbidden:chat" },
    { key: "quota", status: 429, code: "rate_limit:chat" },
  ] as const;

  for (const testCase of cases) {
    const modelId =
      testCase.key === "unsupported_model"
        ? "xai/grok-code-fast-1-thinking"
        : undefined;
    const response = agentModeErrorResponse(testCase.key, "ar", modelId);
    const body = (await response.json()) as {
      cause: string;
      code: string;
      message: string;
    };

    assert.equal(response.status, testCase.status);
    assert.equal(body.code, testCase.code);
    assert.ok(body.message.length > 0);
    assert.ok(body.cause.length > 0);
    if (modelId) {
      assert.ok(body.cause.includes(modelId));
    }
  }
});
