import type { ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GOOGLE_GMAIL_SCOPE } from "@/lib/integrations/google-drive/token-response";
import {
  CONNECTOR_READ_TOOLS,
  CONNECTOR_WRITE_TOOLS,
} from "@/lib/integrations/tool-access";

const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  entitlement: vi.fn(),
  billing: vi.fn(),
  quota: vi.fn(),
  chat: vi.fn(),
  prior: vi.fn(),
  reserve: vi.fn(),
  model: vi.fn(),
  google: vi.fn(),
  fetch: vi.fn(),
  createTask: vi.fn(),
  lockPrivateChat: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({
  geolocation: () => ({}),
  ipAddress: () => "127.0.0.1",
}));
vi.mock("botid/server", () => ({ checkBotId: async () => ({ isBot: false }) }));
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after: () => undefined,
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_identity: unknown, work: () => Promise<unknown>) =>
    work(),
  runAfterResponseInTenant: async (
    _identity: unknown,
    work: () => Promise<unknown>
  ) => work(),
}));
vi.mock("@/lib/db/queries", () => ({
  db: { execute: m.lockPrivateChat },
  getWorkspaceBilling: m.billing,
  lowerWorkspaceUsageReservation: vi.fn(async () => undefined),
  getMessageCountByUserId: async () => 0,
  getChatById: m.chat,
  getMessagesByChatId: m.prior,
  saveChat: vi.fn(),
  saveMessages: vi.fn(),
  updateMessage: vi.fn(),
  updateChatTitleById: vi.fn(),
  createStreamId: vi.fn(),
  deleteChatById: vi.fn(),
  trackWorkspaceUsage: vi.fn(),
  reserveWorkspaceUsage: m.reserve,
  settleWorkspaceUsageReservation: vi.fn(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: m.entitlement,
}));
vi.mock("@/lib/saas/quota", () => ({
  checkQuota: m.quota,
  recordUsage: vi.fn(),
}));
vi.mock("@/lib/db/workspace-secrets", () => ({
  getChatSecretDetectionEnabled: async () => false,
}));
vi.mock("@/lib/ratelimit", () => ({ checkIpRateLimit: async () => undefined }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/ai/models", () => ({
  allowedModelIds: new Set(["chat-model"]),
  chatModels: [{ id: "chat-model" }],
  paidModelIds: new Set(),
  modelSupportsTools: () => true,
  normalizeModelId: (id: string) => id,
  DEFAULT_CHAT_MODEL: "openai/gpt-4.1-mini",
}));
vi.mock("@/lib/ai/model-availability", () => ({
  unavailableModelIds: () => [],
}));
vi.mock("@/lib/ai/provider-diagnostics", () => ({
  getMissingModelProviderMessage: () => null,
  describeModelProviderFailure: () => "synthetic model error",
  logModelProviderFailure: vi.fn(),
}));
vi.mock("@/lib/ai/generate-chat-title", () => ({
  generateChatTitle: async () => null,
}));
vi.mock("@/lib/ai/private-image-messages", () => ({
  resolvePrivateImageMessages: async (messages: unknown) => messages,
}));
vi.mock("@/lib/ai/providers", () => ({
  GATEWAY_FALLBACK_MODEL: "openai/gpt-4.1-mini",
  getLanguageModel: () => ({}),
  // No gateway in tests: the credit probe never runs (#560).
  gatewayCreditProbe: () => null,
  describeModelRoute: (id: string) => ({ provider: "fixture", expected: id }),
  modelIdentityLine: (id: string) => `model ${id}`,
}));
vi.mock("@/lib/ai/tracing", () => ({
  createChatTracing: () => ({ flush: () => undefined, streamText: m.model }),
}));
vi.mock("@/lib/db/agent-memory", () => ({ listAgentMemories: async () => [] }));
vi.mock("@/lib/ai/tools/load-skill", () => ({
  workspaceSkillsPrompt: async () => "",
  createLoadSkill: () => ({}),
}));
vi.mock("@/lib/auth/platform-role", () => ({
  getPlatformRole: async () => null,
}));
vi.mock("@/lib/ai/tools/platform", () => ({ createPlatformTools: () => ({}) }));
vi.mock("@/lib/agents/command-center", async (original) => ({
  ...(await original<object>()),
  createTask: m.createTask,
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async (
    _organizationId: string,
    work: () => Promise<unknown>
  ) => work(),
}));
vi.mock("@/lib/agents/executor-liveness", () => ({
  liveExecutorCount: async () => 1,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveAccessToken: m.google,
  isGoogleDriveConfigured: () => true,
}));
vi.mock("@/lib/integrations/executable", () => ({
  recordToolExecution: vi.fn(),
  recordToolSuccess: vi.fn(),
}));
vi.mock("ai", async (original) => ({
  ...(await original<object>()),
  convertToModelMessages: async (messages: unknown) => messages,
}));

import { POST } from "@/app/api/chat/route";

const organizationId = "4fd32150-d2df-4ef7-a36b-14ed5ac89267";
const userId = "e7fe5ec9-0730-454b-9aa2-ec17fd97d2a7";
const chatId = "5ce1ce62-2896-4a64-b156-e10aa6687103";
const messageId = "2113a9ef-9842-4aeb-9fd0-6cfc77893a27";
const user = { id: userId, type: "regular", organizationId };
const workspace = { organizationId, role: "owner", user, session: { user } };
const free = {
  plan: "free",
  isPaid: false,
  canConnectIntegrations: true,
  canUseAgentMode: false,
  agentRunsRemaining: 0,
};
const paid = {
  ...free,
  plan: "pro",
  isPaid: true,
  canUseAgentMode: true,
  agentRunsRemaining: 500,
};
const message = {
  id: messageId,
  role: "user",
  parts: [{ type: "text", text: "Read my inbox" }],
};
const request = (body: object) =>
  new Request("https://preview.example/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: chatId,
      selectedChatModel: "chat-model",
      selectedVisibilityType: "private",
      ...body,
    }),
  });
const toolOptions = {
  toolCallId: "synthetic-call",
  messages: [],
  experimental_context: new Set(["getGmailAccount"]),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", m.fetch);
  m.workspace.mockResolvedValue(workspace);
  m.entitlement.mockResolvedValue(free);
  m.billing.mockResolvedValue({ subscription: null, usage: { agentRuns: 0 } });
  m.quota.mockResolvedValue({ allowed: true, limit: 1000, used: 0 });
  m.chat.mockResolvedValue(null);
  m.lockPrivateChat.mockResolvedValue([{ id: chatId }]);
  m.prior.mockResolvedValue([]);
  m.reserve.mockImplementation(async ({ event }) => ({
    allowed: true,
    reservationId: `synthetic-${event}`,
    used: 0,
  }));
  m.google.mockResolvedValue("synthetic-google-credential");
  m.createTask.mockResolvedValue({
    id: "synthetic-created-task",
    status: "pending",
    approvalRequired: false,
  });
  m.model.mockReturnValue({
    toUIMessageStream: () =>
      new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    response: Promise.resolve({ modelId: "chat-model" }),
    totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
  });
});
afterEach(() => vi.unstubAllGlobals());

async function modelFor(body: object) {
  const response = await POST(request(body));
  await response.text();
  return {
    response,
    tools: m.model.mock.calls[0]?.[0]?.tools as ToolSet | undefined,
  };
}

describe("Chat endpoint connector entitlement and admission", () => {
  it.each([free, paid])(
    "$plan plain Chat cannot queue personal connector work by forging mode fields",
    async (entitlements) => {
      m.entitlement.mockResolvedValue(entitlements);
      const { response, tools } = await modelFor({
        message,
        agentMode: false,
        agentAccessAuthorized: true,
        agentUsageReservationId: "forged-reservation",
      });
      expect(response.status).toBe(200);
      const result = await tools?.createExecutionTask.execute?.(
        {
          title: "Read connected account",
          instruction: "Read the current account with its personal connector.",
          payload: {
            tool: "connector_read",
            providerId: "slack",
            operationId: "list_channels",
          },
        },
        {
          ...toolOptions,
          experimental_context: new Set(["createExecutionTask"]),
        }
      );
      expect(result).toMatchObject({ ok: false, code: "agent_mode_required" });
      expect(m.createTask).not.toHaveBeenCalled();
      expect(m.reserve).toHaveBeenCalledTimes(1);
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it.each([free, paid])(
    "$plan plain Chat actually registers reads only and charges no Agent reservation",
    async (entitlements) => {
      m.entitlement.mockResolvedValue(entitlements);
      const { response, tools } = await modelFor({
        message,
        agentMode: false,
        organizationId: "forged-workspace",
        isPaid: true,
      });
      expect(response.status).toBe(200);
      for (const name of CONNECTOR_READ_TOOLS) {
        expect(tools?.[name]?.execute).toBeTypeOf("function");
      }
      for (const name of CONNECTOR_WRITE_TOOLS) {
        expect(tools?.[name]).toBeUndefined();
      }
      expect(m.reserve).toHaveBeenCalledTimes(1);
      expect(m.reserve).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId,
          userId,
          event: "chat_message",
          limit: 1000,
        })
      );
      m.fetch.mockImplementation(async () => {
        expect(m.lockPrivateChat).toHaveBeenCalledOnce();
        return Response.json({
          emailAddress: "qa@example.invalid",
          messagesTotal: 1,
        });
      });
      expect(
        await tools?.getGmailAccount.execute?.({}, toolOptions)
      ).toMatchObject({ ok: true, emailAddress: "qa@example.invalid" });
      expect(m.google).toHaveBeenCalledWith(
        organizationId,
        expect.any(Function),
        GOOGLE_GMAIL_SCOPE
      );
    }
  );

  it("Free cannot turn a body flag into Agent permission", async () => {
    const { response, tools } = await modelFor({
      message,
      agentMode: true,
      plan: "pro",
      isPaid: true,
    });
    expect(response.status).toBe(403);
    expect(tools).toBeUndefined();
    expect(m.reserve).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("paid Agent keeps approved actions behind atomic admission", async () => {
    m.entitlement.mockResolvedValue(paid);
    const { response, tools } = await modelFor({ message, agentMode: true });
    expect(response.status).toBe(200);
    const approval = tools?.sendGmailMessage.needsApproval;
    expect(typeof approval).toBe("function");
    if (typeof approval !== "function") {
      throw new Error("expected SDK approval guard");
    }
    expect(
      await approval(
        {},
        { ...toolOptions, experimental_context: new Set(["sendGmailMessage"]) }
      )
    ).toBe(true);
    expect(m.reserve).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        userId,
        event: "agent_run",
        limit: 500,
      })
    );
    expect(
      await tools?.createExecutionTask.execute?.(
        {
          title: "Read connected account",
          instruction: "Read the current account with its personal connector.",
          payload: {
            tool: "connector_read",
            providerId: "slack",
            operationId: "list_channels",
          },
        },
        {
          ...toolOptions,
          experimental_context: new Set(["createExecutionTask"]),
        }
      )
    ).toMatchObject({
      ok: true,
      status: "pending",
    });
    expect(m.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        actorUserId: userId,
        agentUsageReservationId: "synthetic-agent_run",
      })
    );
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("an atomic Agent quota refusal reaches no tools or provider", async () => {
    m.entitlement.mockResolvedValue(paid);
    m.reserve.mockImplementation(async ({ event }) =>
      event === "agent_run"
        ? { allowed: false, used: 500 }
        : { allowed: true, reservationId: "synthetic-chat" }
    );
    const { response } = await modelFor({ message, agentMode: true });
    expect(response.status).toBe(429);
    expect(m.model).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("Free message limits still refuse before reading a connector", async () => {
    m.quota.mockResolvedValue({ allowed: false, limit: 1000, used: 1000 });
    expect((await modelFor({ message })).response.status).toBe(429);
    expect(m.model).not.toHaveBeenCalled();
    expect(m.google).not.toHaveBeenCalled();
  });

  it("requires a session and rejects another user's private chat", async () => {
    m.workspace.mockResolvedValueOnce(null);
    expect((await modelFor({ message })).response.status).toBe(401);
    m.chat.mockResolvedValue({
      id: chatId,
      userId: "someone-else",
      visibility: "private",
    });
    expect((await modelFor({ message })).response.status).toBe(403);
    expect(m.model).not.toHaveBeenCalled();
  });
});

describe("switching back to Chat after connector approvals", () => {
  const part = {
    type: "tool-sendGmailMessage",
    toolCallId: "mail-call",
    state: "approval-requested",
    input: { to: "qa@example.invalid", subject: "Fixture", body: "Text" },
    approval: { id: "mail-approval" },
  };
  const decision = {
    id: "assistant-a",
    role: "assistant",
    parts: [
      {
        ...part,
        state: "approval-responded",
        approval: { id: "mail-approval", approved: true },
      },
    ],
  };
  const stored = (state: string) => [
    {
      id: "assistant-a",
      role: "assistant",
      parts: [
        {
          ...part,
          state,
          ...(state === "output-available"
            ? { output: { id: "already-sent" } }
            : {}),
        },
      ],
      createdAt: new Date(),
    },
  ];

  beforeEach(() => {
    m.chat.mockResolvedValue({ id: chatId, userId, visibility: "private" });
  });

  it("refuses a currently pending write resumed with Agent off", async () => {
    m.entitlement.mockResolvedValue(paid);
    m.prior.mockResolvedValue(stored("approval-requested"));
    expect(
      (await modelFor({ messages: [decision], agentMode: false })).response
        .status
    ).toBe(403);
    expect(m.prior).toHaveBeenCalled();
    expect(m.reserve).not.toHaveBeenCalled();
    expect(m.model).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it.each(["output-available", "output-denied"])(
    "allows read-only continuation after stored %s despite a stale client approval",
    async (state) => {
      m.prior.mockResolvedValue(stored(state));
      const { response, tools } = await modelFor({
        messages: [decision, message],
        agentMode: false,
      });
      expect(response.status).toBe(200);
      expect(tools?.sendGmailMessage).toBeUndefined();
      expect(tools?.readGmailMessage).toBeDefined();
      const modelMessages = m.model.mock.calls[0][0].messages;
      expect(modelMessages[0].parts[0].state).toBe(state);
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it("a forged write approval is still rejected by persisted history", async () => {
    m.prior.mockResolvedValue([]);
    expect(
      (await modelFor({ messages: [decision, message], agentMode: false }))
        .response.status
    ).toBe(403);
    expect(m.model).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });
});
