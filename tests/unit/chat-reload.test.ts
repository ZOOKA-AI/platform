import { act, createElement, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/(chat)/api/chat/[id]/stream/route";
import { Chat } from "@/components/chat";
import type { ChatMessage } from "@/lib/types";
import { createClientComponentRoot } from "../support/client-component-dom";

// Real Chat, React state, AI SDK HTTP transport, GET handler and timers.
// The project database, push registration and unrelated presentation are local doubles.
const fixture = vi.hoisted(() => ({
  rows: vi.fn(),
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
  send: vi.fn() as (message: Omit<ChatMessage, "id">) => Promise<void>,
  status: "",
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: "org",
    session: { user: { id: "actor" } },
  }),
}));
vi.mock("@/lib/db/queries", () => ({
  getMessagesByChatId: fixture.rows,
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
  useChatVisibility: () => ({ visibilityType: "private" }),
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
  id: "reply",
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
async function mount(history: unknown[] = [user]) {
  await root.render(
    createElement(
      StrictMode,
      null,
      createElement(Chat, {
        id: chatId,
        initialMessages: history as ChatMessage[],
        initialChatModel: "test",
        initialVisibilityType: "private",
        autoResume: true,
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
  vi.stubEnv("REDIS_URL", "");
  fixture.headers.mockResolvedValue({ "X-Zooka-Push": "test-ticket" });
  fixture.owner.mockResolvedValue({ userId: "actor" });
  fixture.rows.mockResolvedValue([user]);
  fetchMock.mockImplementation(async (url, init) => {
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
  expect(fixture.messages.map((m) => m.id)).toEqual([turnId, "reply"]);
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
  expect(fixture.messages.map((m) => m.id)).toEqual([turnId, "reply"]);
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
it("rejects an out-of-date turn and denies another member without handing out saved content", async () => {
  fixture.rows.mockResolvedValue([user, saved]);
  expect((await getReply(`/?recover=1&turnId=${chatId}`)).status).toBe(409);
  fixture.owner.mockResolvedValue({ userId: "another" });
  fixture.rows.mockClear();
  expect((await getReply(`/?recover=1&turnId=${turnId}`)).status).toBe(403);
  expect(fixture.rows).not.toHaveBeenCalled();
});
