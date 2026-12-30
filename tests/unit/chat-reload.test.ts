import { act, createElement, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PATCH } from "@/app/(chat)/api/chat/[id]/denial/route";
import { GET } from "@/app/(chat)/api/chat/[id]/stream/route";
import { Chat } from "@/components/chat";
import {
  checkReturningConnection,
  rememberLastUserMessage,
  savePendingTask,
} from "@/lib/agent/pending-task";
import { rebuildApprovalHistory } from "@/lib/ai/approval-history";
import type { ChatMessage } from "@/lib/types";
import { createClientComponentRoot } from "../support/client-component-dom";

// Real Chat, React state, AI SDK HTTP transport, GET handler and timers.
// The project database, push registration and unrelated presentation are local doubles.
const fixture = vi.hoisted(() => ({
  rows: vi.fn(),
  claim: vi.fn(),
  owner: vi.fn(),
  headers: vi.fn(),
  notice: vi.fn(),
  messages: [] as ChatMessage[],
  decide: vi.fn() as (answer: {
    id: string;
    approved: boolean;
  }) => Promise<void>,
  stop: vi.fn() as () => Promise<void>,
  retry: vi.fn() as () => void,
  retryArtifact: vi.fn() as () => void,
  send: vi.fn() as (
    message: Omit<ChatMessage, "id">,
    options?: { headers: Record<string, string> }
  ) => Promise<void>,
  status: "",
  visibility: "private",
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: "org",
    session: { user: { id: "actor" } },
  }),
}));
vi.mock("@/lib/db/queries", () => ({
  getMessagesByChatId: (input: { latestOnly?: boolean }) =>
    fixture
      .rows()
      .then((rows: unknown[]) => (input.latestOnly ? rows.slice(-1) : rows)),
  claimToolApproval: fixture.claim,
  getChatById: fixture.owner,
  getStreamIdsByChatId: async () => [],
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "actor" } } }),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("swr", () => ({
  default: () => ({}),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));
vi.mock("swr/infinite", () => ({ unstable_serialize: vi.fn() }));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({
    isGuest: false,
    lang: "ar",
    canUseAgentMode: true,
    refreshAgentUsage: async () => undefined,
  }),
}));
vi.mock("@/lib/notifications/push-client", () => ({
  replyPushHeaders: fixture.headers,
}));
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: () => null,
  AlertDialogContent: () => null,
  AlertDialogHeader: () => null,
  AlertDialogTitle: () => null,
  AlertDialogDescription: () => null,
  AlertDialogFooter: () => null,
  AlertDialogCancel: () => null,
  AlertDialogAction: () => null,
}));
vi.mock("@/components/chat-header", () => ({ ChatHeader: () => null }));
vi.mock("@/components/guest-paywall-dialog", () => ({
  GuestPaywallDialog: () => null,
}));
vi.mock("@/components/neural-background", () => ({
  NeuralBackground: () => null,
}));
vi.mock("@/components/agent-activity", () => ({ AgentActivity: () => null }));
vi.mock("@/components/artifact", () => ({
  Artifact: (props: { onRetry: typeof fixture.retryArtifact }) => {
    fixture.retryArtifact = props.onRetry;
    return null;
  },
}));
vi.mock("@/components/data-stream-provider", () => ({
  useDataStream: () => ({ setDataStream: vi.fn() }),
}));
vi.mock("@/components/messages", () => ({
  Messages: (props: {
    messages: ChatMessage[];
    addToolApprovalResponse: typeof fixture.decide;
  }) => {
    fixture.messages = props.messages;
    fixture.decide = props.addToolApprovalResponse;
    return null;
  },
}));
vi.mock("@/components/multimodal-input", () => ({
  MultimodalInput: (props: {
    stop: typeof fixture.stop;
    onRetry: typeof fixture.retry;
    sendMessage: typeof fixture.send;
    status: string;
  }) => {
    fixture.stop = props.stop;
    fixture.retry = props.onRetry;
    fixture.send = props.sendMessage;
    fixture.status = props.status;
    return null;
  },
}));
vi.mock("@/components/sidebar-history", () => ({
  getChatHistoryPaginationKey: vi.fn(),
}));
vi.mock("@/components/toast", () => ({ toast: fixture.notice }));
vi.mock("@/hooks/use-artifact", () => ({ useArtifactSelector: () => false }));
vi.mock("@/hooks/use-chat-visibility", () => ({
  useActiveChatVisibility: () => ({
    visibilityType: fixture.visibility,
    refreshChatHistory: vi.fn(async () => undefined),
  }),
}));
vi.mock("@/hooks/use-guest-quota", () => ({ useGuestQuota: () => ({}) }));
vi.mock("@/hooks/use-voice-mode", () => ({
  useVoiceMode: () => ({ voiceMode: false }),
}));

const chatId = "33333333-3333-4333-8333-333333333333";
const turnId = "44444444-4444-4444-8444-444444444444";
const user = {
  id: turnId,
  role: "user",
  parts: [{ type: "text", text: "أنشئ مستندًا واحدًا" }],
  createdAt: new Date(),
};
const saved = {
  id: "55555555-5555-4555-8555-555555555555",
  role: "assistant",
  parts: [{ type: "text", text: "تم الحفظ" }],
  createdAt: new Date(),
};
const pending = {
  ...saved,
  parts: [
    {
      type: "tool-updateDocument",
      toolCallId: "edit",
      state: "approval-requested",
      input: { id: "draft", description: "تعديل" },
      approval: { id: "decision" },
    },
  ],
};
const claimed = {
  ...pending,
  parts: [
    {
      ...pending.parts[0],
      state: "output-error",
      errorText: "document_edit_unverified",
      approval: { id: "decision", approved: true },
    },
  ],
};
const fetchMock = vi.fn<typeof fetch>();
let root: Awaited<ReturnType<typeof createClientComponentRoot>>;

function getReply(path: string) {
  return GET(new Request(new URL(path, "https://test.invalid")), {
    params: Promise.resolve({ id: chatId }),
  });
}
async function mount(history: unknown[] = [user], autoResume = true) {
  await root.render(
    createElement(
      StrictMode,
      null,
      createElement(Chat, {
        id: chatId,
        initialMessages: history as ChatMessage[],
        initialChatModel: "test",
        initialVisibilityType: "private",
        autoResume,
        isReadonly: false,
      })
    )
  );
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
beforeEach(async () => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  fixture.visibility = "private";
  vi.stubEnv("REDIS_URL", "");
  fixture.headers.mockResolvedValue({ "X-Zooka-Push": "test-ticket" });
  fixture.owner.mockResolvedValue({ userId: "actor" });
  fixture.rows.mockResolvedValue([user]);
  fixture.claim.mockImplementation(async ({ expected, claimed }) => {
    const rows = await fixture.rows();
    if (JSON.stringify(rows.at(-1).parts) !== JSON.stringify(expected)) {
      return false;
    }
    fixture.rows.mockResolvedValue([
      ...rows.slice(0, -1),
      { ...rows.at(-1), parts: claimed },
    ]);
    return true;
  });
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PATCH") {
      return PATCH(
        new Request(new URL(String(url), "https://test.invalid"), init),
        { params: Promise.resolve({ id: chatId }) }
      );
    }
    if (init?.method === "POST") {
      throw new TypeError("Lost network response");
    }
    return getReply(String(url));
  });
  vi.stubGlobal("fetch", fetchMock);
  root = await createClientComponentRoot();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  await root.unmount();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("sends the confirmed visibility chosen after mounting the new chat", async () => {
  await mount([], false);
  fixture.visibility = "public";
  await mount([], false);
  fetchMock.mockResolvedValueOnce(
    Response.json({ code: "rate_limit:chat" }, { status: 429 })
  );
  await act(async () => {
    await fixture.send({
      role: "user",
      parts: [{ type: "text", text: "First message" }],
    });
  });
  const request = fetchMock.mock.calls.find(
    ([, init]) => init?.method === "POST"
  );
  expect(request).toBeDefined();
  expect(JSON.parse(String(request?.[1]?.body)).selectedVisibilityType).toBe(
    "public"
  );
});

it("resumes after a reload mid-run through HTTP 204 and a late DB commit without repeating the POST", async () => {
  await mount();
  await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fixture.status).toBe("submitted");
  await act(async () => {
    fixture.retry();
    fixture.retryArtifact();
  });
  await advance(2000);
  expect(fixture.messages).toHaveLength(1);
  fixture.rows.mockResolvedValue([user, saved]);
  await advance(3000);
  expect(fixture.messages.map((m) => m.id)).toEqual([turnId, saved.id]);
  expect(fetchMock.mock.calls.map(([, options]) => options?.method)).toEqual([
    "GET",
    "GET",
    "GET",
  ]);
  expect(
    fetchMock.mock.calls.every(([url]) =>
      String(url).includes(`turnId=${turnId}`)
    )
  ).toBe(true);
  expect(fixture.headers).not.toHaveBeenCalled();
});

it("shares one explicit retry between the chat and artifact composers until it settles", async () => {
  vi.stubGlobal("navigator", { onLine: true, userAgent: "test" });
  const refusal = () =>
    Response.json({ code: "rate_limit:chat" }, { status: 429 });
  await mount([user, saved]);
  fetchMock.mockResolvedValueOnce(refusal());
  await act(async () => {
    await fixture.send({
      role: "user",
      parts: [{ type: "text", text: "رسالة جديدة" }],
    });
  });
  expect(fixture.status).toBe("error");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const pending = Promise.withResolvers<Response>();
  fetchMock.mockReturnValueOnce(pending.promise);
  await act(async () => {
    fixture.retry();
    fixture.retryArtifact();
    fixture.retry();
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fixture.status).toBe("submitted");
  await act(async () => {
    pending.resolve(refusal());
  });
  expect(fixture.status).toBe("error");
  fetchMock.mockResolvedValueOnce(refusal());
  await act(async () => {
    fixture.retryArtifact();
  });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(
    fetchMock.mock.calls.every(([, init]) => init?.method === "POST")
  ).toBe(true);
});

it("recovers an already committed SSE reply once and leaves no poll running", async () => {
  fixture.rows.mockResolvedValue([user, saved]);
  await mount();
  await advance(5000);
  expect(fixture.messages.map((m) => m.id)).toEqual([turnId, saved.id]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("a stop cancels the outstanding read-only wait", async () => {
  await mount();
  await advance(5);
  await act(async () => fixture.stop());
  fixture.rows.mockResolvedValue([user, saved]);
  await advance(10_000);
  expect(fixture.messages.map((m) => m.id)).toEqual([turnId]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([pending, claimed])(
  "restores the completed approval after a reload from $parts.0.state without submitting another decision",
  async (snapshot) => {
    fixture.rows.mockResolvedValue([user, snapshot]);
    await mount([user, snapshot]);
    await advance(2000);
    expect(fixture.notice).not.toHaveBeenCalled();
    fixture.rows.mockResolvedValue([user, saved]);
    await advance(3000);
    expect(fixture.messages.at(-1)?.parts).toEqual(saved.parts);
    expect(
      fetchMock.mock.calls.every(([, options]) => options?.method === "GET")
    ).toBe(true);
  }
);
it.each([true, false])(
  "submits explicit document decision %s once even after a lost response",
  async (approved) => {
    fixture.rows.mockResolvedValue([user, pending]);
    await mount([user, pending]);
    const decide = async () => fixture.decide({ id: "decision", approved });
    await act(decide);
    await advance(5);
    await act(decide);
    if (approved) {
      fixture.rows.mockResolvedValue([user, claimed]);
    }
    await advance(2000);
    const posts = fetchMock.mock.calls.filter(
      ([, init]) => init?.method === "POST"
    );
    expect(posts).toHaveLength(1);
    expect(fixture.headers).toHaveBeenCalledWith("actor");
    expect(new Headers(posts[0][1]?.headers).get("X-Zooka-Push")).toBe(
      "test-ticket"
    );
    const body = JSON.parse(String(posts[0][1]?.body));
    expect(body.messages.at(-1).parts[0].approval).toMatchObject({
      id: "decision",
      approved,
    });
    fixture.rows.mockResolvedValue([user, saved]);
    await advance(3000);
    expect(fixture.messages.at(-1)?.parts).toEqual(saved.parts);
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")
    ).toHaveLength(1);
  }
);
const pendingNormal = (id: string) => ({
  ...pending.parts[0],
  type: "tool-counter",
  toolCallId: id,
  approval: { id },
});
it.each([true, false])(
  "waits for both decisions and submits one batch (first approved=%s)",
  async (first) => {
    const pair = {
      ...pending,
      parts: [pendingNormal("one"), pendingNormal("two")],
    };
    fixture.rows.mockResolvedValue([user, pair]);
    await mount([user, pair]);
    const posts = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    await act(async () => fixture.decide({ id: "one", approved: first }));
    await advance(5);
    expect(posts()).toHaveLength(0);
    await act(async () => fixture.decide({ id: "two", approved: !first }));
    await advance(5);
    await act(async () => fixture.decide({ id: "one", approved: first }));
    expect(posts()).toHaveLength(1);
    const body = JSON.parse(String(posts()[0][1]?.body));
    expect(body.messages.at(-1).parts).toMatchObject([
      { approval: { id: "one", approved: first } },
      { approval: { id: "two", approved: !first } },
    ]);
  }
);

it("keeps the denial final when an approved sibling begins streaming", async () => {
  const pair = {
    ...pending,
    parts: [pendingNormal("one"), pendingNormal("two")],
  };
  fixture.rows.mockResolvedValue([user, pair]);
  await mount([user, pair]);
  await act(async () => fixture.decide({ id: "two", approved: true }));
  const pendingWrite = Promise.withResolvers<Response>();
  const pendingReply = Promise.withResolvers<Response>();
  fetchMock
    .mockReturnValueOnce(pendingWrite.promise)
    .mockReturnValueOnce(pendingReply.promise);
  let refusal!: Promise<void>;
  await act(async () => {
    refusal = fixture.decide({ id: "one", approved: false });
  });
  expect(fixture.status).toBe("submitted");
  await act(async () => {
    pendingWrite.resolve(await decline());
    await refusal;
  });
  expect(fixture.status).toBe("submitted");
  expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual([
    "PATCH",
    "POST",
  ]);
  const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
  expect(body.messages.at(-1).parts).toMatchObject([
    { state: "output-denied", approval: { id: "one", approved: false } },
    { state: "approval-responded", approval: { id: "two", approved: true } },
  ]);
  const stream = [
    { type: "start", messageId: pair.id },
    { type: "text-start", id: "stream" },
    { type: "text-delta", id: "stream", delta: "ok" },
    { type: "text-end", id: "stream" },
    { type: "finish" },
  ]
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("");
  await act(async () => {
    pendingReply.resolve(
      new Response(`${stream}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      })
    );
  });
  await advance(5);
  expect(fixture.messages.at(-1)?.parts.at(-1)).toMatchObject({
    type: "text",
    text: "ok",
  });
  expect(fixture.messages.at(-1)?.parts[0]).toMatchObject({
    state: "output-denied",
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("does not auto-resume a denied plain tool and sends the next turn once", async () => {
  const single = { ...pending, parts: [pendingNormal("one")] };
  fixture.rows.mockResolvedValue([user, single]);
  await mount([user, single]);
  await act(async () => fixture.decide({ id: "one", approved: false }));
  await advance(5);
  const posts = () =>
    fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(posts()).toHaveLength(0);
  await act(async () =>
    fixture.send({ role: "user", parts: [{ type: "text", text: "next" }] })
  );
  await advance(5);
  expect(posts()).toHaveLength(1);
  const body = JSON.parse(String(posts()[0][1]?.body));
  expect(body.messages.at(-2).parts[0].approval.approved).toBe(false);
  expect(body.messages.at(-1).role).toBe("user");
});

it("finishes a slow denial before a new send and allows a new approval on the same call ID", async () => {
  const single = { ...pending, parts: [pendingNormal("one")] };
  fixture.rows.mockResolvedValue([user, single]);
  await mount([user, single]);
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  fetchMock.mockImplementationOnce(async () => {
    await slow;
    return decline();
  });
  let writes!: Promise<unknown>;
  await act(async () => {
    writes = Promise.all([
      fixture.decide({ id: "one", approved: false }),
      fixture.send({
        role: "user",
        parts: [{ type: "text", text: "new turn" }],
      }),
    ]);
  });
  const posts = () =>
    fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(posts()).toHaveLength(0);
  await act(async () => {
    release();
    await writes;
  });
  await advance(1);
  expect(posts()).toHaveLength(1);
  const history = JSON.parse(String(posts()[0][1]?.body)).messages;
  expect(history.at(-2).parts[0].state).toBe("output-denied");
  const next = { ...pendingNormal("one"), approval: { id: "next" } };
  const decision = {
    ...next,
    state: "approval-responded",
    approval: { id: "next", approved: true },
  };
  const result = rebuildApprovalHistory(
    [...history, { role: "assistant", parts: [decision] }],
    [
      ...(await fixture.rows()),
      { ...user, id: "new-turn" },
      { ...saved, id: "new-reply", parts: [next] },
    ],
    (rows) => rows as ChatMessage[]
  );
  expect(result).toMatchObject({
    ok: true,
    decisions: 1,
    claim: { messageId: "new-reply" },
  });
});

it("persists a plain denial before reload without a model POST", async () => {
  const single = { ...pending, parts: [pendingNormal("one")] };
  fixture.rows.mockResolvedValue([user, single]);
  await mount([user, single]);
  await act(async () => fixture.decide({ id: "one", approved: false }));
  await advance(1);
  const writes = fetchMock.mock.calls.filter(
    ([, init]) => init?.method === "PATCH"
  );
  expect(writes).toHaveLength(1);
  expect(fixture.messages.at(-1)?.parts[0]).toMatchObject({
    state: "output-denied",
    approval: { id: "one", approved: false },
  });
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({
    messageId: single.id,
    approvalId: "one",
    toolCallId: "one",
  });
  await root.unmount();
  root = await createClientComponentRoot();
  const stored = await fixture.rows();
  await mount(stored);
  await advance(1);
  expect(fixture.messages.at(-1)?.parts[0]).toMatchObject({
    state: "output-denied",
    approval: { id: "one", approved: false },
  });
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false
  );
});

function decline(
  extra: Record<string, unknown> = {},
  origin = "https://test.invalid"
) {
  return PATCH(
    new Request(`https://test.invalid/api/chat/${chatId}/denial`, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        messageId: saved.id,
        approvalId: "one",
        toolCallId: "one",
        ...extra,
      }),
    }),
    { params: Promise.resolve({ id: chatId }) }
  );
}

it("retries an unconfirmed denial without prematurely hiding the request", async () => {
  const single = { ...pending, parts: [pendingNormal("one")] };
  fixture.rows.mockResolvedValue([user, single]);
  await mount([user, single]);
  fetchMock.mockRejectedValueOnce(new TypeError("offline"));
  await act(async () => fixture.decide({ id: "one", approved: false }));
  expect(fixture.notice).toHaveBeenCalledWith(
    expect.objectContaining({ type: "error" })
  );
  expect(fixture.messages.at(-1)?.parts[0]).toMatchObject({
    state: "approval-requested",
  });
  expect(fixture.claim).not.toHaveBeenCalled();
  await act(async () => fixture.decide({ id: "one", approved: false }));
  expect(fixture.claim).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false
  );
});

it("declining the same call twice is idempotent and leaves its sibling untouched", async () => {
  const other = pendingNormal("two");
  fixture.rows.mockResolvedValue([
    user,
    { ...pending, parts: [pendingNormal("one"), other] },
  ]);
  expect((await decline()).status).toBe(204);
  expect((await decline()).status).toBe(204);
  expect(fixture.claim).toHaveBeenCalledTimes(1);
  expect(fixture.claim).toHaveBeenCalledWith(
    expect.objectContaining({
      organizationId: "org",
      userId: "actor",
      chatId,
      messageId: saved.id,
      claimed: [
        expect.objectContaining({
          state: "output-denied",
          approval: { id: "one", approved: false },
        }),
        other,
      ],
    })
  );
});

it("refuses forged inputs, cross-origin requests, stale cards, ambiguous IDs and other owners", async () => {
  const part = pendingNormal("one");
  fixture.rows.mockResolvedValue([user, { ...pending, parts: [part] }]);
  expect((await decline({ approved: true })).status).toBe(400);
  expect((await decline({ input: { x: "client" } })).status).toBe(400);
  expect((await decline({}, "https://other.invalid")).status).toBe(403);
  expect((await decline({ toolCallId: "wrong" })).status).toBe(409);
  expect((await decline({ approvalId: "other" })).status).toBe(409);
  expect((await decline({ messageId: turnId })).status).toBe(409);
  for (const parts of [
    [part, part],
    [{ ...part, type: "tool-updateDocument" }],
    [part, { type: "step-start" }],
    [{ ...part, state: "output-available" }],
    [{ ...part, state: "output-error" }],
  ]) {
    fixture.rows.mockResolvedValue([user, { ...pending, parts }]);
    expect((await decline()).status).toBe(409);
  }
  fixture.owner.mockResolvedValue({ userId: "other" });
  fixture.rows.mockClear();
  expect((await decline()).status).toBe(403);
  expect(fixture.rows).not.toHaveBeenCalled();
  expect(fixture.claim).not.toHaveBeenCalled();
});

it("a competing approval wins over a stale refusal without any overwrite", async () => {
  const part = pendingNormal("one");
  fixture.rows.mockResolvedValue([user, { ...pending, parts: [part] }]);
  fixture.claim.mockImplementationOnce(async () => {
    fixture.rows.mockResolvedValue([
      user,
      {
        ...pending,
        parts: [
          {
            ...part,
            state: "output-error",
            errorText: "tool_action_unverified",
            approval: { id: "one", approved: true },
          },
        ],
      },
    ]);
    return false;
  });
  expect((await decline()).status).toBe(409);
  expect(fixture.claim).toHaveBeenCalledTimes(1);
});

it("rejects an out-of-date turn and denies another member without handing out saved content", async () => {
  fixture.rows.mockResolvedValue([user, saved]);
  expect((await getReply(`/?recover=1&turnId=${chatId}`)).status).toBe(409);
  fixture.owner.mockResolvedValue({ userId: "another" });
  fixture.rows.mockClear();
  expect((await getReply(`/?recover=1&turnId=${turnId}`)).status).toBe(403);
  expect(fixture.rows).not.toHaveBeenCalled();
});

it("keeps the original code scope on manual retries without attaching it to an ordinary follow-up", async () => {
  vi.stubGlobal("navigator", { onLine: true, userAgent: "test" });
  await mount([user, saved]);
  fetchMock.mockImplementation(async () =>
    Response.json({ code: "rate_limit:chat" }, { status: 429 })
  );
  const headers = {
    "x-zooka-document-author": "actor",
    "x-zooka-document-workspace": "original",
  };
  await act(async () => {
    await fixture.send(
      { role: "user", parts: [{ type: "text", text: "review code" }] },
      { headers }
    );
  });
  expect(fixture.status).toBe("error");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(async () => {
    fixture.retry();
    fixture.retryArtifact();
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const inputs = fetchMock.mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)).message
  );
  expect(inputs[0].id).toEqual(inputs[1].id);
  for (const [, init] of fetchMock.mock.calls) {
    const sent = new Headers(init?.headers);
    expect(sent.get("x-zooka-document-author")).toBe("actor");
    expect(sent.get("x-zooka-document-workspace")).toBe("original");
  }
  await act(async () => {
    await fixture.send({
      role: "user",
      parts: [{ type: "text", text: "ordinary" }],
    });
  });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const next = new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers);
  expect(next.has("x-zooka-document-author")).toBe(false);
  expect(next.has("x-zooka-document-workspace")).toBe(false);
});

function connectorStorage() {
  const values = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
}

it.each([false, true])(
  "actual Chat supersedes a pending OAuth request when sending (fileOnly=%s)",
  async (fileOnly) => {
    connectorStorage();
    await mount([user, saved]);
    rememberLastUserMessage(chatId, "Old request", "old-message");
    savePendingTask(chatId, "gmail");
    fetchMock.mockResolvedValue(
      Response.json({ code: "rate_limit:chat" }, { status: 429 })
    );
    await act(async () => {
      await fixture.send({
        role: "user",
        parts: fileOnly
          ? [
              {
                type: "file",
                mediaType: "image/png",
                url: "https://fixture.invalid/image.png",
                filename: "image.png",
              },
            ]
          : [{ type: "text", text: "New request" }],
      });
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    if (fileOnly) {
      expect(savePendingTask(chatId, "gmail")).toBeNull();
    } else {
      expect(savePendingTask(chatId, "gmail")).toMatchObject({
        text: "New request",
      });
    }
  }
);

it("actual retry invalidates a slow OAuth probe before regeneration settles", async () => {
  connectorStorage();
  vi.stubGlobal("navigator", { onLine: true, userAgent: "test" });
  await mount([user, saved]);
  fetchMock.mockResolvedValue(
    Response.json({ code: "rate_limit:chat" }, { status: 429 })
  );
  await act(async () => {
    await fixture.send({
      role: "user",
      parts: [{ type: "text", text: "Current request" }],
    });
  });
  expect(fixture.status).toBe("error");
  savePendingTask(chatId, "gmail");
  let finish: ((response: Response) => void) | undefined;
  fetchMock.mockImplementation(async (url) => {
    if (String(url).endsWith("/probe")) {
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }
    return Response.json({ code: "rate_limit:chat" }, { status: 429 });
  });
  const checking = checkReturningConnection(chatId, "google_drive");
  await act(async () => {
    fixture.retry();
  });
  if (!finish) {
    throw new Error("Probe did not start");
  }
  finish(Response.json({ providerId: "gmail", state: "VERIFIED", ok: true }));
  expect(await checking).toMatchObject({ verified: true, task: null });
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/probe"))
  ).toHaveLength(1);
});
