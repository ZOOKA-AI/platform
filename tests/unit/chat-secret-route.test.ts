import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream, streamText, tool } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  commanderActiveDb,
  commanderContextEnded,
  runWithCommanderDb,
} from "@/lib/db/tenant-context";
import { uuidSchema } from "@/lib/validation/chat";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  missingProvider: vi.fn(),
  modelSupportsTools: vi.fn(),
  create: vi.fn(),
  saveChat: vi.fn(),
  saveMessages: vi.fn(),
  createStreamId: vi.fn(),
  startStream: vi.fn(),
  updateMessage: vi.fn(),
  transition: vi.fn(),
  title: vi.fn(),
  model: vi.fn(),
  language: vi.fn(),
  serveExact: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  chat: vi.fn(),
  prior: vi.fn(),
  notify: vi.fn(),
  commitReached: vi.fn(),
  commit: undefined as Promise<void> | undefined,
  commitError: undefined as Error | undefined,
  tenantOn: false,
  metered: false,
  claim: vi.fn(),
  writes: [] as unknown[],
  streams: [] as unknown[],
}));

vi.mock("@vercel/functions", () => ({
  geolocation: () => ({}),
  ipAddress: () => "127.0.0.1",
}));
vi.mock("resumable-stream", () => ({
  createResumableStreamContext: () => ({
    createNewResumableStream: mocks.startStream,
  }),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: () => undefined,
}));
vi.mock("@/lib/db/tenant", async (original) => ({
  ...(await original<typeof import("@/lib/db/tenant")>()),
  tenantScopeEnabled: () => mocks.tenantOn,
}));
vi.mock("@/lib/auth/platform-role", () => ({
  getPlatformRole: async () => null,
}));
vi.mock("@/lib/saas/chat-failure", () => ({ recordChatFailure: vi.fn() }));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: "org-1",
    role: "owner",
    user: { id: "user-1", organizationId: "org-1" },
    session: { user: { id: "user-1", type: "regular" } },
  }),
}));
vi.mock("@/lib/ai/tool-session", () => ({
  hasValidSupabaseIdentity: async () => true,
  matchesToolSession: () => true,
}));
vi.mock("@/lib/db/private-chat", () => ({
  containsPrivateFile: (part: { type?: string }) =>
    ["file", "image", "source-document"].includes(part.type ?? ""),
  isPublicChatTool: (name: string) =>
    ["getWeather", "searchWeb", "readUrl", "listConnectorMatrix"].includes(
      name
    ),
  lockChatForPrivateSources: async () => true,
}));
vi.mock("@/lib/notifications/push-server", () => ({
  notifyReply: mocks.notify,
}));
vi.mock("@/lib/db/workspace-secrets", () => ({
  getChatSecretDetectionEnabled: mocks.enabled,
  createWorkspaceSecret: mocks.create,
}));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: async () => ({
    subscription: null,
    usage: { agentRuns: 0 },
  }),
  getMessageCountByUserId: async () => 0,
  claimToolApproval: mocks.claim,
  getChatById: mocks.chat,
  getMessagesByChatId: mocks.prior,
  saveChat: mocks.saveChat,
  saveMessages: mocks.saveMessages,
  updateMessage: mocks.updateMessage,
  replaceChatApprovalPart: mocks.transition,
  updateChatTitleById: vi.fn(),
  createStreamId: mocks.createStreamId,
  deleteChatById: vi.fn(),
  trackWorkspaceUsage: vi.fn(),
  reserveWorkspaceUsage: mocks.reserve,
  lowerWorkspaceUsageReservation: vi.fn(async () => undefined),
  settleWorkspaceUsageReservation: mocks.settle,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async () => ({
    canUseAgentMode: mocks.metered,
    plan: mocks.metered ? "pro" : "free",
  }),
}));
vi.mock("@/lib/saas/quota", () => ({
  checkQuota: async () => ({ allowed: true }),
  recordUsage: vi.fn(),
}));
vi.mock("@/lib/ratelimit", () => ({ checkIpRateLimit: async () => undefined }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/ai/models", () => ({
  allowedModelIds: new Set([
    "chat-model",
    "openai/gpt-4.1-mini",
    "openai/gpt-6-luna",
    "google/gemini-2.5-flash-lite",
  ]),
  chatModels: [{ id: "chat-model" }],
  paidModelIds: new Set(["openai/gpt-6-luna"]),
  modelSupportsTools: mocks.modelSupportsTools,
  normalizeModelId: (id: string) =>
    id === "openai/gpt-5-mini" ? "openai/gpt-6-luna" : id,
  DEFAULT_CHAT_MODEL: "openai/gpt-4.1-mini",
}));
vi.mock("@/lib/ai/model-availability", () => ({
  unavailableModelIds: () => [],
}));
vi.mock("@/lib/ai/provider-diagnostics", () => ({
  getMissingModelProviderMessage: mocks.missingProvider,
  describeModelProviderFailure: () => "error",
  logModelProviderFailure: vi.fn(),
}));
vi.mock("@/lib/ai/generate-chat-title", () => ({
  generateChatTitle: mocks.title,
}));
vi.mock("@/lib/ai/private-image-messages", () => ({
  resolvePrivateImageMessages: async (messages: unknown) => messages,
}));
vi.mock("@/lib/ai/providers", () => ({
  GATEWAY_FALLBACK_MODEL: "openai/gpt-4.1-mini",
  canServeExactModel: (id: string) => mocks.serveExact(id),
  getLanguageModel: (id: string, hooks: unknown) => mocks.language(id, hooks),
  // No gateway in tests: the credit probe never runs.
  gatewayCreditProbe: () => null,
  describeModelRoute: (id: string) => ({ provider: "test", expected: id }),
  modelIdentityLine: (id: string) => `model ${id}`,
}));
vi.mock("@/lib/ai/tracing", () => ({
  createChatTracing: () => ({
    flush: () => undefined,
    streamText: mocks.model,
  }),
}));
vi.mock("@/lib/db/agent-memory", () => ({ listAgentMemories: async () => [] }));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantTransaction: async (
    context: unknown,
    work: () => Promise<unknown>
  ) => {
    const lifetime = { active: true };
    try {
      const result = await runWithCommanderDb(
        { context, phase: "request" },
        work,
        lifetime
      );
      mocks.commitReached();
      if (mocks.commit) {
        await mocks.commit;
      }
      if (mocks.commitError) {
        throw mocks.commitError;
      }
      return result;
    } finally {
      lifetime.active = false;
    }
  },
  runAfterResponseInTenant: async (
    context: unknown,
    work: () => Promise<unknown>
  ) =>
    mocks.tenantOn
      ? runWithCommanderDb({ context, phase: "finish" }, work)
      : work(),
  runInTenantPhase: async (context: unknown, work: () => Promise<unknown>) =>
    runWithCommanderDb({ context, phase: "short" }, work),
}));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    convertToModelMessages: async (
      messages: Parameters<typeof actual.convertToModelMessages>[0]
    ) => (mocks.metered ? actual.convertToModelMessages(messages) : messages),
    createUIMessageStream: (
      config: Parameters<typeof actual.createUIMessageStream>[0]
    ) => {
      mocks.streams.push(config);
      return actual.createUIMessageStream(config);
    },
    createUIMessageStreamResponse: ({
      stream,
      consumeSseStream,
    }: Parameters<typeof actual.createUIMessageStreamResponse>[0]) =>
      actual.createUIMessageStreamResponse({
        consumeSseStream,
        stream: stream.pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              mocks.writes.push(chunk);
              controller.enqueue(chunk);
            },
          })
        ),
      }),
  };
});

const id = "3f6a1d2e-4b5c-4d7e-8f90-1a2b3c4d5e6f";
const secret = ["gh", "p_", "a".repeat(36)].join("");
const message = () => ({
  id,
  role: "user",
  parts: [{ type: "text", text: `hello ${secret}` }],
});
const post = (body: object) =>
  new Request("https://example.test/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id,
      selectedChatModel: "chat-model",
      selectedVisibilityType: "private",
      ...body,
    }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.modelSupportsTools.mockReset().mockImplementation(() => mocks.metered);
  mocks.missingProvider.mockReset().mockReturnValue(undefined);
  mocks.saveMessages.mockReset();
  mocks.settle.mockReset();
  mocks.serveExact.mockReset().mockReturnValue(false);
  mocks.language.mockReset().mockReturnValue({});
  mocks.updateMessage.mockResolvedValue(true);
  mocks.writes.length = 0;
  mocks.streams.length = 0;
  mocks.tenantOn = false;
  mocks.metered = false;
  mocks.claim.mockResolvedValue(true);
  mocks.commit = undefined;
  mocks.commitError = undefined;
  mocks.reserve.mockResolvedValue({
    allowed: true,
    reservationId: "reservation-1",
    used: 0,
  });
  mocks.enabled.mockResolvedValue(true);
  mocks.create.mockResolvedValue({ id: "secret" });
  mocks.chat.mockResolvedValue(null);
  mocks.prior.mockResolvedValue([]);
  mocks.title.mockResolvedValue(null);
  mocks.model.mockReturnValue({
    toUIMessageStream: () =>
      (async function* () {
        yield* [];
      })(),
    response: Promise.resolve({ modelId: "chat-model" }),
    totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
  });
});

it.each(["private", "public"] as const)(
  "exposes only permitted tools to the model in a %s chat",
  async (visibility) => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.metered = true;
    mocks.tenantOn = true;
    mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility });
    const response = await POST(post({ agentMode: true, message: message() }));
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.model).toHaveBeenCalledOnce();
    const tools = mocks.model.mock.calls[0][0].tools;
    expect(tools).toHaveProperty("getWeather");
    if (visibility === "private") {
      expect(tools).toHaveProperty("search_knowledge_base");
      expect(tools).toHaveProperty("query_supabase_records");
    } else {
      expect(Object.keys(tools)).toEqual(
        expect.not.arrayContaining([
          "search_knowledge_base",
          "query_supabase_records",
        ])
      );
      expect(
        Object.keys(tools).every((name) =>
          [
            "getWeather",
            "searchWeb",
            "readUrl",
            "listConnectorMatrix",
          ].includes(name)
        )
      ).toBe(true);
    }
  }
);

it("refuses an automatic turn before quota, title or model execution if no selectable model qualifies", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  const response = await POST(
    post({ selectedChatModel: "route:auto", message: message() })
  );
  expect(response.status).toBe(400);
  expect((await response.json()).cause).toMatch(/cost limit/);
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(mocks.saveMessages).not.toHaveBeenCalled();
  expect(mocks.title).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
});

it.each(["tool-calls", "stop"])(
  "sends reply push only for a completed private reply (finish=%s)",
  async (finishReason) => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.model.mockReturnValue({
      toUIMessageStream: () =>
        (async function* () {
          yield { type: "start" };
          yield { type: "text-start", id: "text" };
          yield { type: "text-delta", id: "text", delta: "Reply text" };
          yield { type: "text-end", id: "text" };
        })(),
      finishReason,
      steps: [],
      response: Promise.resolve({ modelId: "chat-model", messages: [] }),
      totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
    });
    const request = post({ message: message() });
    request.headers.set("x-zooka-push", "test-ticket");
    const response = await POST(request);
    expect(response.status).toBe(200);
    await response.text();
    const continuing = finishReason === "tool-calls";
    expect(mocks.writes).toContainEqual(
      expect.objectContaining({ type: "data-run-report" })
    );
    if (continuing) {
      expect(mocks.writes).toContainEqual(
        expect.objectContaining({ type: "data-continuation" })
      );
      expect(mocks.notify).not.toHaveBeenCalled();
    } else {
      expect(mocks.notify).toHaveBeenCalledOnce();
      expect(mocks.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          ticket: "test-ticket",
          userId: "user-1",
          organizationId: "org-1",
        })
      );
    }
  }
);
it("uses the same valid UUID for the Stream row and the resumable Redis stream", async () => {
  vi.stubEnv("REDIS_URL", "redis://example.invalid");
  try {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(200);
    const body = await response.text();
    await vi.waitFor(() => expect(mocks.startStream).toHaveBeenCalledTimes(1));
    const [streamId, openStream] = mocks.startStream.mock.calls[0];
    expect(uuidSchema.safeParse(streamId).success).toBe(true);
    expect(streamId).not.toBe(id);
    expect(mocks.createStreamId).toHaveBeenCalledExactlyOnceWith({
      chatId: id,
      organizationId: "org-1",
      streamId,
    });
    const copy = new Response(
      openStream().pipeThrough(new TextEncoderStream())
    );
    expect(await copy.text()).toBe(body);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("reserves and settles the admitted model for a saved Mini chat", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  const selected = "google/gemini-2.5-flash-lite";
  const requested = "openai/gpt-5-mini";
  mocks.serveExact.mockImplementation((name: string) => name === selected);
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
  mocks.prior.mockResolvedValue([
    {
      id: "old",
      chatId: id,
      role: "user",
      parts: [{ type: "text", text: "Earlier turn" }],
      attachments: [],
      createdAt: new Date(),
    },
  ]);
  const response = await POST(
    post({ selectedChatModel: requested, message: message() })
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(mocks.language).toHaveBeenCalledWith(
    selected,
    expect.objectContaining({ admittedModels: [selected] })
  );
  expect(mocks.reserve).toHaveBeenCalledWith(
    expect.objectContaining({ event: "chat_message", quantity: 1 })
  );
  expect(mocks.settle).toHaveBeenCalledWith(
    expect.objectContaining({ reservationId: "reservation-1", outcome: "keep" })
  );
  expect(mocks.writes).toContainEqual(
    expect.objectContaining({
      type: "data-run-report",
      data: expect.objectContaining({
        model: expect.objectContaining({ requested }),
        routing: expect.objectContaining({ selected }),
      }),
    })
  );
});

it.each(["openai/gpt-5-mini", "openai/gpt-6-luna"])(
  "refuses %s before reserving when no eligible model is available",
  async (selectedChatModel) => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    const response = await POST(
      post({ selectedChatModel, message: message() })
    );
    expect(response.status).toBe(400);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.language).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.title).not.toHaveBeenCalled();
  }
);

it("reports recorded usage at catalog price without claiming a settled charge", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  const response = await POST(
    post({ selectedChatModel: "openai/gpt-4.1-mini", message: message() })
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(mocks.writes).toContainEqual(
    expect.objectContaining({
      type: "data-run-report",
      data: expect.objectContaining({
        routing: expect.objectContaining({
          usageEstimateUsd: 0.000_002,
          actualCostUsd: null,
        }),
      }),
    })
  );
});

it.each([true, false])(
  "two simultaneous approval requests dispatch and meter at most once (approved=%s)",
  async (approved) => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.metered = true;
    mocks.tenantOn = true;
    mocks.chat.mockResolvedValue({
      id,
      userId: "user-1",
      visibility: "private",
    });
    const pending = {
      type: "tool-counter",
      toolCallId: "count-once",
      input: {},
      state: "approval-requested",
      approval: { id: "gate-once" },
    };
    const answered = {
      ...pending,
      state: "approval-responded",
      approval: { ...pending.approval, approved },
    };
    const stored = [
      {
        id: "u1",
        chatId: id,
        role: "user",
        parts: [{ type: "text", text: "check" }],
        attachments: [],
        createdAt: new Date(),
      },
      {
        id: "a1",
        chatId: id,
        role: "assistant",
        parts: [pending],
        attachments: [],
        createdAt: new Date(),
      },
    ];
    const read = Promise.withResolvers<void>();
    // Interleave the two requests deterministically. Both read the pending
    // row before the first one reaches admission, then the second resumes.
    const admitted = Promise.withResolvers<void>();
    let readers = 0;
    mocks.prior.mockImplementation(async () => {
      const snapshot = structuredClone(stored);
      readers += 1;
      if (readers === 2) {
        read.resolve();
        await admitted.promise;
      }
      await read.promise;
      return snapshot;
    });
    // Model the conditional write. The PostgreSQL suite checks real atomicity.
    let claimed = false;
    function take() {
      if (claimed) {
        return false;
      }
      claimed = true;
      return true;
    }
    mocks.claim.mockImplementation(
      async ({ expected }) =>
        expected[0].state !== "approval-requested" || take()
    );
    const charges = new Set<string>();
    mocks.reserve.mockImplementation(async ({ approval }) => {
      admitted.resolve();
      if (approval && !take()) {
        return { allowed: false, used: charges.size, approvalConflict: true };
      }
      const reservationId = `run-${charges.size}`;
      charges.add(reservationId);
      return { allowed: true, reservationId, used: 0 };
    });
    mocks.settle.mockImplementation(async ({ outcome, reservationId }) => {
      if (outcome === "void") {
        charges.delete(reservationId);
      }
    });
    const execute = vi.fn(async () => ({ ok: true }));
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream<LanguageModelV3StreamPart>({
          chunks: [
            { type: "text-start", id: "a" },
            { type: "text-delta", id: "a", delta: "ok" },
            { type: "text-end", id: "a" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: undefined },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });
    mocks.model.mockImplementation(({ messages }) =>
      streamText({
        model,
        messages,
        maxRetries: 0,
        tools: {
          counter: tool({
            inputSchema: z.object({}),
            needsApproval: true,
            execute,
          }),
        },
      })
    );
    const send = async () => {
      const response = await POST(
        post({
          agentMode: true,
          messages: [{ role: "assistant", id: "a1", parts: [answered] }],
        })
      );
      const body = await response.text();
      return { status: response.status, body };
    };
    const responses = await Promise.all([send(), send()]);
    const statuses = responses.map((result) => result.status);
    expect(
      responses.find((result) => result.status === 200)?.body
    ).not.toContain("database_temporarily_read_only");
    expect(readers).toBe(2);
    expect({
      runs: execute.mock.calls.length,
      charged: charges.size,
      statuses: statuses.sort(),
    }).toEqual({
      runs: approved ? 1 : 0,
      charged: approved ? 1 : 0,
      statuses: [200, 403],
    });
    expect(mocks.model).toHaveBeenCalledTimes(1);
    expect(
      mocks.reserve.mock.calls.every(
        ([request]) => request.event === "agent_run"
      )
    ).toBe(true);
    expect(mocks.updateMessage).not.toHaveBeenCalled();
    expect(mocks.claim).toHaveBeenCalledTimes(1);
    expect(mocks.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        claimed: expect.arrayContaining([
          expect.objectContaining({
            toolCallId: "count-once",
            state: approved ? "output-available" : "output-denied",
          }),
        ]),
        messageId: "a1",
        chatId: id,
        userId: "user-1",
        organizationId: "org-1",
        expected: [
          expect.objectContaining({
            state: approved ? "output-error" : "output-denied",
          }),
        ],
      })
    );
  }
);

it("keeps a prior approval in the UI but out of the SDK when a new call is denied", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
  const old = {
    type: "tool-counter",
    toolCallId: "old-call",
    input: {},
    state: "approval-responded",
    approval: { id: "prior-approval", approved: true },
  };
  const pending = {
    ...old,
    toolCallId: "new-call",
    state: "approval-requested",
    approval: { id: "new-approval" },
  };
  const denied = {
    ...pending,
    state: "approval-responded",
    approval: { id: "new-approval", approved: false },
  };
  mocks.prior.mockResolvedValue([
    {
      id: "first",
      chatId: id,
      role: "user",
      parts: [{ type: "text", text: "check" }],
      attachments: [],
      createdAt: new Date(),
    },
    {
      id: "second",
      chatId: id,
      role: "assistant",
      parts: [old, pending],
      attachments: [],
      createdAt: new Date(),
    },
  ]);
  const response = await POST(
    post({ messages: [{ id: "second", role: "assistant", parts: [denied] }] })
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(mocks.model).toHaveBeenCalledTimes(1);
  const input = mocks.model.mock.calls[0][0].messages;
  expect(JSON.stringify(input)).not.toContain("prior-approval");
  expect(input.at(-1).parts).toContainEqual(denied);
  expect(mocks.streams[0]).toMatchObject({
    originalMessages: [{ id: "first" }, { id: "second", parts: [old, denied] }],
  });
});

it("commits a prior plain denial without resuming it or waiving the subsequent user charge", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  const pending = {
    type: "tool-counter",
    toolCallId: "first",
    state: "approval-requested",
    input: {},
    approval: { id: "deny" },
  };
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
  mocks.prior.mockResolvedValue([
    { id: "prior", role: "assistant", parts: [pending], createdAt: new Date() },
  ]);
  const denied = {
    ...pending,
    state: "approval-responded",
    approval: { id: "deny", approved: false },
  };
  const next = { id, role: "user", parts: [{ type: "text", text: "next" }] };
  const response = await POST(
    post({
      messages: [{ role: "assistant", id: "prior", parts: [denied] }, next],
    })
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(mocks.claim).toHaveBeenCalledTimes(1);
  expect(mocks.claim.mock.calls[0][0].claimed[0].state).toBe("output-denied");
  expect(mocks.model).toHaveBeenCalledTimes(1);
  expect(mocks.model.mock.calls[0][0].messages.at(-1)).toMatchObject(next);
  expect(mocks.reserve).toHaveBeenCalledTimes(1);
  expect(mocks.reserve.mock.calls[0][0].event).toBe("chat_message");
  expect(mocks.settle.mock.calls[0][0].outcome).toBe("keep");
});

it("voids the Agent run when a new turn after a saved denial fails before output", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  mocks.metered = true;
  mocks.tenantOn = true;
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
  const prior = {
    id: "prior",
    role: "assistant",
    createdAt: new Date(),
    parts: [
      {
        type: "tool-counter",
        toolCallId: "prior-call",
        input: {},
        state: "output-denied",
        approval: { id: "declined", approved: false },
      },
    ],
  };
  mocks.prior.mockResolvedValue([prior]);
  mocks.reserve.mockImplementation(async ({ event }) => ({
    allowed: true,
    reservationId: event,
    used: 0,
  }));
  mocks.model.mockImplementationOnce(() => {
    throw new Error("synthetic provider failure before output");
  });
  const next = { id, role: "user", parts: [{ type: "text", text: "next" }] };
  const response = await POST(
    post({ agentMode: true, messages: [prior, next] })
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(mocks.model).toHaveBeenCalledOnce();
  expect(mocks.claim).not.toHaveBeenCalled();
  expect(mocks.settle).toHaveBeenCalledTimes(2);
  expect(mocks.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      reservationId: "chat_message",
      outcome: "failed",
    })
  );
  expect(mocks.settle).toHaveBeenCalledWith(
    expect.objectContaining({ reservationId: "agent_run", outcome: "void" })
  );
});

it("charges a new user message sent with the full approval history (no quota bypass)", async () => {
  // Before this, any request carrying `messages` skipped the reservation, so a new turn sent in
  // that shape got a full reply at zero units (independent review of #560, finding 1).
  const { POST } = await import("@/app/(chat)/api/chat/route");
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "private" });
  mocks.prior.mockResolvedValue([
    {
      id: "old",
      chatId: id,
      role: "user",
      parts: message().parts,
      attachments: [],
      createdAt: new Date(),
    },
  ]);
  const response = await POST(
    post({ selectedChatModel: "openai/gpt-4.1-mini", messages: [message()] })
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(mocks.reserve).toHaveBeenCalledWith(
    expect.objectContaining({
      event: "chat_message",
      organizationId: "org-1",
      quantity: 1,
    })
  );
  // The reservation is kept after the reply (never released), and the new turn is stored.
  await vi.waitFor(() =>
    expect(mocks.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: "reservation-1",
        outcome: "keep",
      })
    )
  );
  expect(mocks.settle).not.toHaveBeenCalledWith(
    expect.objectContaining({ reservationId: "reservation-1", outcome: "void" })
  );
  expect(JSON.stringify(mocks.saveMessages.mock.calls)).toContain(
    `"id":"${id}"`
  );
  expect(mocks.updateMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ id })
  );
});

describe("chat POST secret handling", () => {
  it("redacts before title, storage, model and client stream with detection enabled", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    const response = await POST(
      post({ message: message(), secretDetectionEnabled: false })
    );
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.enabled).toHaveBeenCalledWith("org-1");
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        createdBy: "user-1",
        value: secret,
      })
    );
    for (const payload of [
      mocks.saveMessages.mock.calls,
      mocks.title.mock.calls,
      mocks.model.mock.calls,
      mocks.writes,
    ]) {
      expect(JSON.stringify(payload)).not.toContain(secret);
      expect(JSON.stringify(payload)).toContain("🔒 $GITHUB_TOKEN_");
    }
  });

  it("redacts approval messages, request history and older stored turns before model use", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.chat.mockResolvedValue({
      id,
      userId: "user-1",
      visibility: "private",
    });
    mocks.prior.mockResolvedValue([
      {
        id: "old",
        chatId: id,
        role: "user",
        parts: message().parts,
        attachments: [],
        createdAt: new Date(),
      },
    ]);
    const response = await POST(
      post({ messages: [message()], history: [message()] })
    );
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    for (const payload of [
      mocks.updateMessage.mock.calls,
      mocks.model.mock.calls,
      mocks.streams,
      mocks.writes,
    ]) {
      expect(JSON.stringify(payload)).not.toContain(secret);
      expect(JSON.stringify(payload)).toContain("🔒 $GITHUB_TOKEN_");
    }
  });

  it("rejects conflicting redaction without sending the previous content back to storage", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.chat.mockResolvedValue({
      id,
      userId: "user-1",
      visibility: "private",
    });
    mocks.prior.mockResolvedValue([
      {
        id: "old",
        role: "assistant",
        rowVersion: "v1",
        parts: message().parts,
        createdAt: new Date(),
      },
    ]);
    mocks.updateMessage.mockResolvedValueOnce(false);
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(403);
    expect(mocks.updateMessage).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: "v1" })
    );
    expect(JSON.stringify(mocks.updateMessage.mock.calls)).not.toContain(
      secret
    );
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("honors the workspace setting, not a request override", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.enabled.mockResolvedValue(false);
    const response = await POST(
      post({ message: message(), secretDetectionEnabled: true })
    );
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.saveMessages.mock.calls)).toContain(secret);
    expect(JSON.stringify(mocks.title.mock.calls)).toContain(secret);
  });

  it("redacts a ZOOKA MCP key even when the workspace turned detection off (#557 review)", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.enabled.mockResolvedValue(false);
    const mcpKey = ["zk", "_mcp_", "q".repeat(29), "-_A"].join("");
    const response = await POST(
      post({
        message: {
          id,
          role: "user",
          parts: [{ type: "text", text: `my key ${mcpKey} and ${secret}` }],
        },
      })
    );
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.create).not.toHaveBeenCalled();
    for (const payload of [
      mocks.saveMessages.mock.calls,
      mocks.title.mock.calls,
      mocks.model.mock.calls,
      mocks.writes,
    ]) {
      expect(JSON.stringify(payload)).not.toContain(mcpKey);
    }
    // The workspace's own choice still applies to third-party credentials.
    expect(JSON.stringify(mocks.saveMessages.mock.calls)).toContain(secret);
  });

  it("with detection off, a malformed stored row neither blocks the chat nor gets rewritten", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.enabled.mockResolvedValue(false);
    mocks.chat.mockResolvedValue({
      id,
      userId: "user-1",
      visibility: "private",
    });
    mocks.prior.mockResolvedValue([
      {
        id: "legacy",
        chatId: id,
        role: "assistant",
        parts: "legacy text",
        attachments: [],
        createdAt: new Date(),
      },
    ]);
    const response = await POST(
      post({
        message: {
          id: "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5c",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      })
    );
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.updateMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: "legacy" })
    );
  });

  it("fails closed without logging or invoking title, storage or model when the vault fails", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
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
    Object.assign(new Error('relation "OtherTable" does not exist'), {
      code: "42P01",
    }),
  ])(
    "fails closed when the workspace setting cannot be read: %s",
    async (error) => {
      const { POST } = await import("@/app/(chat)/api/chat/route");
      mocks.enabled.mockRejectedValue(error);
      const response = await POST(post({ message: message() }));
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(secret);
      expect(mocks.saveChat).not.toHaveBeenCalled();
      expect(mocks.model).not.toHaveBeenCalled();
    }
  );
});

describe("chat read-only write incident", () => {
  const readOnly = () =>
    new Error("private database detail", { cause: { code: "25006" } });

  it("returns a retryable response if the initial save is rejected", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.saveMessages.mockRejectedValueOnce(readOnly());
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(await response.json()).toMatchObject({
      cause: "database_temporarily_read_only",
    });
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it("sends the localized retry code in the stream if storing the reply fails", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.saveMessages
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(readOnly());
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(
      '"errorText":"database_temporarily_read_only"'
    );
    expect(mocks.saveMessages).toHaveBeenCalledTimes(2);
  });
});

describe("chat provider admission ordering", () => {
  it.each([false, true])(
    "preserves the actual flag-off/on callback context (tenant=%s) without shared fallback from an ended scope",
    async (enabled) => {
      const { POST } = await import("@/app/(chat)/api/chat/route");
      mocks.tenantOn = enabled;
      mocks.title.mockImplementation(async () => {
        expect(commanderActiveDb()).toBeNull();
        expect(commanderContextEnded()).toBe(enabled);
        return "A synthetic title";
      });
      mocks.saveMessages.mockImplementation(async () => {
        expect(commanderContextEnded()).toBe(false);
        if (enabled) {
          expect(commanderActiveDb()).not.toBeNull();
        } else {
          expect(commanderActiveDb()).toBeNull();
        }
      });
      const response = await POST(post({ message: message() }));
      expect(response.status).toBe(200);
      await response.text();
      expect(mocks.title).toHaveBeenCalledOnce();
      expect(mocks.saveMessages).toHaveBeenCalledTimes(2);
    }
  );
  it("waits for the outer commit before the eager reply and title providers start", async () => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.tenantOn = true;
    let release!: () => void;
    let reached!: () => void;
    mocks.commit = new Promise<void>((resolve) => {
      release = resolve;
    });
    const committing = new Promise<void>((resolve) => {
      reached = resolve;
    });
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
    const { POST } = await import("@/app/(chat)/api/chat/route");
    mocks.reserve.mockResolvedValueOnce({ allowed: false, used: 10 });
    const response = await POST(post({ message: message() }));
    expect(response.status).toBe(429);
    expect(mocks.title).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "handles failed outer commit with early refusal=%s and no provider or unhandled rejection",
    async (early) => {
      const { POST } = await import("@/app/(chat)/api/chat/route");
      mocks.tenantOn = true;
      if (early) {
        mocks.reserve.mockResolvedValueOnce({ allowed: false, used: 10 });
      }
      mocks.commitError = new Error("synthetic commit failed");
      await expect(POST(post({ message: message() }))).rejects.toThrow(
        "synthetic commit failed"
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(mocks.title).not.toHaveBeenCalled();
      expect(mocks.model).not.toHaveBeenCalled();
    }
  );
});

it.each([false, true])(
  "redacts a billing refusal after stream start and settles output=%s once",
  async (hasOutput) => {
    const { POST } = await import("@/app/(chat)/api/chat/route");
    const { recordChatFailure } = await import("@/lib/saas/chat-failure");
    const marker = "synthetic-private-provider-detail";
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.metered = true;
      mocks.tenantOn = true;
      mocks.reserve.mockImplementation(async ({ event }) => ({
        allowed: true,
        reservationId: event,
        used: 0,
      }));
      const chunks: LanguageModelV3StreamPart[] = [];
      if (hasOutput) {
        chunks.push(
          { type: "text-start", id: "part" },
          { type: "text-delta", id: "part", delta: "visible content" },
          { type: "text-end", id: "part" }
        );
      }
      chunks.push({
        type: "error",
        error: Object.assign(new Error(marker), {
          statusCode: 503,
          cause: { status: 402, code: "insufficient_quota" },
        }),
      });
      const model = new MockLanguageModelV3({
        doStream: async () => ({ stream: simulateReadableStream({ chunks }) }),
      });
      mocks.language.mockReturnValue(model);
      mocks.model.mockImplementation((options) => streamText(options));
      const response = await POST(
        post({
          agentMode: true,
          message: {
            id,
            role: "user",
            parts: [{ type: "text", text: "test" }],
          },
        })
      );
      const body = await response.text();
      expect(body).not.toContain(marker);
      expect(body.includes("visible content")).toBe(hasOutput);
      expect(log.mock.calls.flat().map(String).join(" ")).not.toContain(marker);
      expect(model.doStreamCalls).toHaveLength(1);
      expect(recordChatFailure).toHaveBeenCalledOnce();
      const err = vi.mocked(recordChatFailure).mock.calls[0][0].error;
      expect(err).toMatchObject({ statusCode: 402, isRetryable: false });
      expect(err).not.toHaveProperty("cause");
      expect(mocks.settle).toHaveBeenCalledTimes(2);
      for (const [event, failure] of [
        ["chat_message", "failed"],
        ["agent_run", "void"],
      ]) {
        expect(mocks.settle).toHaveBeenCalledWith(
          expect.objectContaining({
            reservationId: event,
            outcome: hasOutput ? "keep" : failure,
          })
        );
      }
    } finally {
      log.mockRestore();
    }
  }
);

it("refuses a file attached to a public chat before saving it or invoking a provider", async () => {
  const { POST } = await import("@/app/(chat)/api/chat/route");
  mocks.chat.mockResolvedValue({ id, userId: "user-1", visibility: "public" });
  const response = await POST(
    post({
      selectedVisibilityType: "private",
      message: {
        ...message(),
        parts: [
          {
            type: "file",
            mediaType: "image/png",
            name: "sample.png",
            url: "/api/files/org-1/user-1/fixture.png",
          },
        ],
      },
    })
  );
  expect(response.status).toBe(403);
  expect(mocks.saveMessages).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
});
