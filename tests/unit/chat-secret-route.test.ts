import { beforeEach, describe, expect, it, vi } from "vitest";
import { commanderActiveDb, commanderContextEnded, runWithCommanderDb } from "@/lib/db/tenant-context";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  create: vi.fn(),
  saveChat: vi.fn(),
  saveMessages: vi.fn(),
  updateMessage: vi.fn(),
  transition: vi.fn(),
  title: vi.fn(),
  model: vi.fn(),
  chat: vi.fn(),
  prior: vi.fn(),
  modelSupportsTools: vi.fn(),
  missingProvider: vi.fn(),
  reserve: vi.fn(),
  commitReached: vi.fn(),
  commit: undefined as Promise<void> | undefined,
  commitError: undefined as Error | undefined,
  tenantOn: false,
  writes: [] as unknown[],
  streams: [] as unknown[],
}));

vi.mock("@vercel/functions", () => ({ geolocation: () => ({}), ipAddress: () => "127.0.0.1" }));
vi.mock("botid/server", () => ({ checkBotId: async () => ({ isBot: false }) }));
vi.mock("next/server", async (importOriginal) => ({ ...await importOriginal<object>(), after: () => {} }));
vi.mock("@/lib/db/tenant", async (original) => ({
  ...await original<typeof import("@/lib/db/tenant")>(), tenantScopeEnabled: () => mocks.tenantOn,
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: "org-1", role: "owner", user: { id: "user-1", organizationId: "org-1" },
    session: { user: { id: "user-1", type: "regular" } },
  }),
}));
vi.mock("@/lib/auth/platform-role", () => ({ getPlatformRole: async () => null }));
vi.mock("@/lib/db/workspace-secrets", () => ({
  getChatSecretDetectionEnabled: mocks.enabled,
  createWorkspaceSecret: mocks.create,
}));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: async () => ({ subscription: null, usage: { agentRuns: 0 } }),
  getMessageCountByUserId: async () => 0,
  getChatById: mocks.chat,
  getMessagesByChatId: mocks.prior,
  saveChat: mocks.saveChat,
  saveMessages: mocks.saveMessages,
  updateMessage: mocks.updateMessage,
  replaceChatApprovalPart: mocks.transition,
  updateChatTitleById: vi.fn(),
  createStreamId: vi.fn(),
  deleteChatById: vi.fn(),
  trackWorkspaceUsage: vi.fn(),
  reserveWorkspaceUsage: mocks.reserve,
  settleWorkspaceUsageReservation: vi.fn(),
}));
vi.mock("@/lib/saas/entitlements", () => ({ getWorkspaceEntitlements: async () => ({ canUseAgentMode: false, plan: "free" }) }));
vi.mock("@/lib/saas/quota", () => ({ checkQuota: async () => ({ allowed: true }), recordUsage: vi.fn() }));
vi.mock("@/lib/ratelimit", () => ({ checkIpRateLimit: async () => {} }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/ai/models", () => ({
  allowedModelIds: new Set(["chat-model"]),
  chatModels: [{ id: "chat-model" }],
  paidModelIds: new Set(),
  modelSupportsTools: mocks.modelSupportsTools,
}));
vi.mock("@/lib/ai/model-availability", () => ({ unavailableModelIds: () => [] }));
vi.mock("@/lib/ai/provider-diagnostics", () => ({
  getMissingModelProviderMessage: mocks.missingProvider,
  describeModelProviderFailure: () => "error",
  logModelProviderFailure: vi.fn(),
}));
vi.mock("@/lib/ai/generate-chat-title", () => ({ generateChatTitle: mocks.title }));
vi.mock("@/lib/ai/private-image-messages", () => ({ resolvePrivateImageMessages: async (messages: unknown) => messages }));
vi.mock("@/lib/ai/providers", () => ({
  GATEWAY_FALLBACK_MODEL: "openai/gpt-4.1-mini",
  getLanguageModel: () => ({}),
  describeModelRoute: (id: string) => ({ provider: "test", expected: id }),
  modelIdentityLine: (id: string) => `model ${id}`,
}));
vi.mock("@/lib/ai/tracing", () => ({
  createChatTracing: () => ({ flush: () => {}, streamText: mocks.model }),
}));
vi.mock("@/lib/db/agent-memory", () => ({ listAgentMemories: async () => [] }));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantTransaction: async (context: unknown, work: () => Promise<unknown>) => {
    const lifetime = { active: true };
    try {
      const result = await runWithCommanderDb({ context, phase: "request" }, work, lifetime);
      mocks.commitReached();
      if (mocks.commit) await mocks.commit;
      if (mocks.commitError) throw mocks.commitError;
      return result;
    } finally { lifetime.active = false; }
  },
  runAfterResponseInTenant: async (context: unknown, work: () => Promise<unknown>) =>
    mocks.tenantOn ? runWithCommanderDb({ context, phase: "finish" }, work) : work(),
  runInTenantPhase: async (context: unknown, work: () => Promise<unknown>) =>
    runWithCommanderDb({ context, phase: "short" }, work),
}));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    convertToModelMessages: async (messages: unknown) => messages,
    createUIMessageStream: (config: Parameters<typeof actual.createUIMessageStream>[0]) => {
      mocks.streams.push(config);
      return actual.createUIMessageStream(config);
    },
    createUIMessageStreamResponse: ({ stream }: { stream: ReadableStream }) =>
      actual.createUIMessageStreamResponse({
        stream: stream.pipeThrough(new TransformStream({
          transform(chunk, controller) {
            mocks.writes.push(chunk);
            controller.enqueue(chunk);
          },
        })),
      }),
  };
});

const id = "3f6a1d2e-4b5c-4d7e-8f90-1a2b3c4d5e6f";
const secret = ["gh", "p_", "a".repeat(36)].join("");
const message = () => ({ id, role: "user", parts: [{ type: "text", text: `hello ${secret}` }] });
const post = (body: object) => new Request("https://example.test/api/chat", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id, selectedChatModel: "chat-model", selectedVisibilityType: "private", ...body }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.saveMessages.mockReset();
  mocks.updateMessage.mockReset().mockResolvedValue([{ id }]);
  mocks.transition.mockReset().mockResolvedValue(null);
  mocks.missingProvider.mockReset().mockReturnValue(null);
  mocks.modelSupportsTools.mockReset().mockReturnValue(false);
  mocks.writes.length = 0;
  mocks.streams.length = 0;
  mocks.tenantOn = false;
  mocks.commit = undefined;
  mocks.commitError = undefined;
  mocks.reserve.mockResolvedValue({ allowed: true, reservationId: "reservation-1", used: 0 });
  mocks.enabled.mockResolvedValue(true);
  mocks.create.mockResolvedValue({ id: "secret" });
  mocks.chat.mockResolvedValue(null);
  mocks.prior.mockResolvedValue([]);
  mocks.title.mockResolvedValue(null);
  mocks.model.mockReturnValue({
    toUIMessageStream: () => (async function* () {})(),
    response: Promise.resolve({ modelId: "chat-model" }),
    totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
  });
});

describe("chat POST secret handling", () => {
  it("redacts before title, storage, model and client stream with detection enabled", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const response = await POST(post({ message: message(), secretDetectionEnabled: false }));
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.enabled).toHaveBeenCalledWith("org-1");
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-1", createdBy: "user-1", value: secret }));
    for (const payload of [mocks.saveMessages.mock.calls, mocks.title.mock.calls, mocks.model.mock.calls, mocks.writes]) {
      expect(JSON.stringify(payload)).not.toContain(secret);
      expect(JSON.stringify(payload)).toContain("🔒 $GITHUB_TOKEN_");
    }
  });

  it("treats a legacy full-history new turn as a quota-reserved and persisted user message", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
    mocks.prior.mockResolvedValue([{ id: "old", chatId: id, role: "user", parts: message().parts, attachments: [], createdAt: new Date() }]);
    const response = await POST(post({ messages: [message()], history: [message()] }));
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).toHaveBeenCalledWith(expect.objectContaining({ event: "chat_message" }));
    expect(mocks.saveMessages).toHaveBeenCalledWith(expect.objectContaining({
      messages: [expect.objectContaining({ id, role: "user" })],
    }));
    // The CAS compares the trusted previous database value. Only the sanitized
    // replacement may be written or appear in the model or response.
    const updates = mocks.updateMessage.mock.calls.map(([update]) => update.parts);
    expect(JSON.stringify(mocks.streams)).not.toContain(secret);
    for (const payload of [mocks.saveMessages.mock.calls, updates, mocks.model.mock.calls, mocks.writes]) {
      expect(JSON.stringify(payload)).not.toContain(secret);
      expect(JSON.stringify(payload)).toContain("🔒 $GITHUB_TOKEN_");
    }
  });

  it("honors the workspace setting, not a request override", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.enabled.mockResolvedValue(false);
    const response = await POST(post({ message: message(), secretDetectionEnabled: true }));
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.saveMessages.mock.calls)).toContain(secret);
    expect(JSON.stringify(mocks.title.mock.calls)).toContain(secret);
  });

  it("fails closed without logging or invoking title, storage or model when the vault fails", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.create.mockRejectedValue(new Error(secret));
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(secret);
    expect(log).not.toHaveBeenCalled();
    expect(mocks.saveChat).not.toHaveBeenCalled();
    expect(mocks.saveMessages).not.toHaveBeenCalled();
    expect(mocks.title).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it.each([
    new Error("database unavailable"),
    Object.assign(new Error("permission denied"), { code: "42501" }),
    Object.assign(new Error('relation "OtherTable" does not exist'), { code: "42P01" }),
  ])("fails closed when the workspace setting cannot be read: %s", async (error) => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.enabled.mockRejectedValue(error);
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(secret);
    expect(mocks.saveChat).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });
});

describe("chat decision admission", () => {
  const approval = { id: "approval-1" };
  const responseId = "44444444-5555-4666-8777-888888888888";
  const proposal = {
    type: "tool-createWorkspaceProject",
    toolCallId: "call-1",
    state: "approval-requested",
    input: { name: "Stored project" },
    approval,
  };
  const decision = { messageId: responseId, toolCallId: proposal.toolCallId, approvalId: approval.id, approved: true };
  const persisted = (parts: unknown[]) => ({ id: responseId, chatId: id, role: "assistant", parts, attachments: [], createdAt: new Date() });

  beforeEach(() => {
    mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
    mocks.prior.mockResolvedValue([persisted([proposal])]);
  });

  it("persists a denial and acknowledges it without provider, model, or quota checks", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const denial = { ...decision, approved: false };
    mocks.missingProvider.mockReturnValue("No model configured");
    mocks.transition.mockResolvedValue([{ state: "output-denied" }]);

    const response = await POST(post({ approvalDecision: denial }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("data-chat-approval");
    expect(mocks.transition).toHaveBeenCalledWith({
      chatId: id,
      organizationId: "org-1",
      userId: "user-1",
      messageId: responseId,
      index: 0,
      expected: proposal,
      next: { ...proposal, state: "output-denied", approval: { ...approval, approved: false } },
      requireLatest: true,
    });
    expect(mocks.missingProvider).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("acknowledges the same durable decision without another transition or provider call", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.prior.mockResolvedValue([persisted([{
      ...proposal, state: "output-available", approval: { ...approval, approved: true },
    }])]);
    const response = await POST(post({ approvalDecision: decision }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("data-chat-approval");
    expect(mocks.transition).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it("leaves an older still-pending part unchanged after a later turn", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.prior.mockResolvedValue([persisted([proposal]), { ...persisted(message().parts), id, role: "user" }]);
    const response = await POST(post({ approvalDecision: decision }));
    expect(response.status).toBe(403);
    expect(mocks.transition).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each(["create_or_update_booking", "trigger_n8n_workflow", "archived_tool"])(
    "leaves the pending %s unclaimed when its executor is absent",
    async (name) => {
      const { POST } = await import("@/app/api/chat/route");
      mocks.modelSupportsTools.mockReturnValue(true);
      mocks.prior.mockResolvedValue([persisted([{ ...proposal, type: `tool-${name}` }])]);
      const response = await POST(post({ approvalDecision: decision, agentMode: false }));
      expect(response.status).toBe(403);
      expect(mocks.transition).not.toHaveBeenCalled();
      expect(mocks.reserve).not.toHaveBeenCalled();
      expect(mocks.model).not.toHaveBeenCalled();
    }
  );

  it.each([
    { input: { name: "Stored project", removedField: "old value" } },
    { providerExecuted: true },
  ])("rejects a changed schema or a provider-only call before reserving or claiming", async (changed) => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.modelSupportsTools.mockReturnValue(true);
    mocks.prior.mockResolvedValue([persisted([{ ...proposal, ...changed }])]);
    const response = await POST(post({ approvalDecision: decision }));
    expect(response.status).toBe(403);
    expect(mocks.transition).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("emits the admission receipt for a fresh, committed approval", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.modelSupportsTools.mockReturnValue(true);
    const row = persisted([proposal]);
    const storedParts = structuredClone(row.parts);
    mocks.prior.mockResolvedValue([row]);
    mocks.transition.mockResolvedValue(persisted([proposal]));
    const response = await POST(post({ approvalDecision: decision }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("data-chat-approval");
    expect(mocks.transition).toHaveBeenCalledWith(expect.objectContaining({
      requireLatest: true, expected: proposal,
    }));
    expect(row.parts).toEqual(storedParts);
  });

  it("leaves the canon and its vault unchanged when an approval loses the latest-message CAS", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const prior = { ...persisted(message().parts), id, role: "user" };
    const latest = persisted([proposal]);
    mocks.modelSupportsTools.mockReturnValue(true);
    mocks.prior
      .mockResolvedValueOnce([prior, latest])
      .mockResolvedValue([prior, latest, { ...prior, id: "newer" }]);
    const response = await POST(post({ approvalDecision: decision }));
    expect(response.status).toBe(403);
    expect(mocks.transition).toHaveBeenCalledOnce();
    expect(mocks.updateMessage).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin browser decision even with a valid session", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const request = post({ approvalDecision: decision });
    request.headers.set("origin", "https://unrelated.example");
    const response = await POST(request);
    expect(response.status).toBe(403);
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.transition).not.toHaveBeenCalled();
  });
});

describe("chat read-only write incident", () => {
  const readOnly = () => new Error("private database detail", { cause: { code: "25006" } });

  it("returns a retryable response if the initial save is rejected", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.saveMessages.mockRejectedValueOnce(readOnly());
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(await response.json()).toMatchObject({ cause: "database_temporarily_read_only" });
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it("sends the localized retry code in the stream if storing the reply fails", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.saveMessages.mockResolvedValueOnce(undefined).mockRejectedValueOnce(readOnly());
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"errorText":"database_temporarily_read_only"');
    expect(mocks.saveMessages).toHaveBeenCalledTimes(2);
  });
});


describe("chat provider admission ordering", () => {

  it.each([false, true])("preserves the actual flag-off/on callback context (tenant=%s) without shared fallback from an ended scope", async (enabled) => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.tenantOn = enabled;
    mocks.title.mockImplementation(async () => {
      expect(commanderActiveDb()).toBeNull();
      expect(commanderContextEnded()).toBe(enabled);
      return "A synthetic title";
    });
    mocks.saveMessages.mockImplementation(async () => {
      expect(commanderContextEnded()).toBe(false);
      if (enabled) expect(commanderActiveDb()).not.toBeNull();
      else expect(commanderActiveDb()).toBeNull();
    });
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.title).toHaveBeenCalledOnce();
    expect(mocks.saveMessages).toHaveBeenCalledTimes(2);
  });
  it("waits for the outer commit before the eager reply and title providers start", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.tenantOn = true;
    let release!: () => void;
    let reached!: () => void;
    mocks.commit = new Promise<void>((resolve) => { release = resolve; });
    const committing = new Promise<void>((resolve) => { reached = resolve; });
    mocks.commitReached.mockImplementationOnce(reached);
    const pending = POST(post({ message: message() }));
    await committing;
    expect(mocks.reserve).toHaveBeenCalledOnce();
    expect(mocks.title).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
    release();
    const response = await pending;
    await response.text();
    expect(mocks.title).toHaveBeenCalledOnce();
    expect(mocks.model).toHaveBeenCalledOnce();
  });

  it("starts neither provider when atomic admission refuses after the early quota read", async () => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.reserve.mockResolvedValueOnce({ allowed: false, used: 10 });
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(429);
    expect(mocks.title).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each([false, true])("handles failed outer commit with early refusal=%s and no provider or unhandled rejection", async (early) => {
    const { POST } = await import("@/app/api/chat/route");
    mocks.tenantOn = true;
    if (early) mocks.reserve.mockResolvedValueOnce({ allowed: false, used: 10 });
    mocks.commitError = new Error("synthetic commit failed");
    await expect(POST(post({ message: message() }))).rejects.toThrow("synthetic commit failed");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(mocks.title).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });
});

it("refuses a file attached to a public chat before saving it or invoking a provider", async () => {
  const { POST } = await import("@/app/api/chat/route");
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "public" });
  const response = await POST(post({
    selectedVisibilityType: "private",
    message: {
      ...message(),
      parts: [{type:"file", mediaType:"image/png", name:"sample.png", url:"/api/files/org-1/user-1/fixture.png"}],
    },
  }));
  expect(response.status).toBe(403);
  expect(mocks.saveMessages).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
});
