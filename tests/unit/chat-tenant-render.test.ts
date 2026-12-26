import { AsyncLocalStorage } from "node:async_hooks";
import { setImmediate } from "node:timers/promises";
import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import type { ExpectStatic } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatPage from "@/app/(chat)/chat/[id]/page";
import ChatLayout from "@/app/(chat)/layout";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import { requireTestFixture } from "./require-test-fixture";

type Workspace = ReturnType<typeof makeWorkspace>;
interface Transaction {
  organizationId: string;
  userId: string;
  open: boolean;
}

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  cookies: vi.fn(),
  chat: vi.fn(),
  messages: vi.fn(),
  billing: vi.fn(),
  entitlements: vi.fn(),
  platformRole: vi.fn(),
  transactions: [] as Transaction[],
}));

vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.workspace,
}));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("@/lib/db/tenant", () => ({ tenantScopeEnabled: () => true }));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantTransaction: async (
    context: Omit<Transaction, "open">,
    work: () => Promise<unknown>
  ) => {
    const transaction = { ...context, open: true };
    mocks.transactions.push(transaction);
    try {
      return await runWithCommanderDb(transaction, work);
    } finally {
      transaction.open = false;
    }
  },
}));
vi.mock("@/lib/db/queries", () => ({
  getChatById: mocks.chat,
  getMessagesByChatId: mocks.messages,
  getWorkspaceBilling: mocks.billing,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/auth/platform-role", () => ({
  getPlatformRole: mocks.platformRole,
}));
vi.mock("@/lib/auth/platform-role-policy", () => ({
  platformRoleSatisfies: () => false,
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/saas/plans", () => ({ workspacePlans: {} }));
vi.mock("@/lib/workspace-name", () => ({
  displayWorkspaceName: (name: string) => name,
}));
vi.mock("@/lib/ai/models", () => ({ DEFAULT_CHAT_MODEL: "test-model" }));
vi.mock("@/lib/utils", () => ({
  convertToUIMessages: (messages: unknown) => messages,
}));

// Client components are opaque host elements. The real page/layout functions,
// withTenantPage, and AsyncLocalStorage implementation are exercised below.
vi.mock("@/components/chat", () => ({ Chat: "chat-probe" }));
vi.mock("@/components/data-stream-handler", () => ({
  DataStreamHandler: "stream-probe",
}));
vi.mock("@/components/app-sidebar", () => ({ AppSidebar: "sidebar-probe" }));
vi.mock("@/components/brand/background-scene", () => ({
  BackgroundScene: "background-probe",
}));
vi.mock("@/components/billing-provider", () => ({
  BillingProvider: "billing-provider-probe",
}));
vi.mock("@/components/data-stream-provider", () => ({
  DataStreamProvider: "stream-provider-probe",
}));
vi.mock("@/components/mobile-bottom-nav", () => ({
  MobileBottomNav: "nav-probe",
}));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarInset: "sidebar-inset-probe",
  SidebarProvider: "sidebar-provider-probe",
}));

const requests = new AsyncLocalStorage<Workspace | null>();

function makeWorkspace(suffix: string) {
  const user = {
    id: `user-${suffix}`,
    organizationId: `org-${suffix}`,
    type: "regular",
  };
  return {
    user,
    session: { user },
    organizationId: user.organizationId,
    role: "owner",
    workspace: { id: user.organizationId, name: `Workspace ${suffix}` },
  };
}

async function requireActiveTransaction(expect: ExpectStatic) {
  // Check after an actual async boundary; merely entering a wrapper is insufficient.
  await setImmediate();
  const workspace = requests.getStore();
  const transaction = commanderActiveDb() as Transaction | null;
  expect(workspace).toBeTruthy();
  expect(transaction?.organizationId).toBe(workspace?.organizationId);
  expect(transaction?.userId).toBe(workspace?.user.id);
  expect(transaction?.open).toBe(true);
  return requireTestFixture(workspace);
}

type RenderElement = ReactElement<{
  children?: ReactNode;
  [key: string]: unknown;
}>;

// Model server-component scheduling: an element returned by a parent is only
// invoked after that parent has resolved. Awaiting the shell alone never executes
// its descendants, and a transaction around that shell has already closed.
async function renderDeferred(
  node: ReactNode | Promise<ReactNode>
): Promise<RenderElement[]> {
  const resolved = await node;
  if (Array.isArray(resolved)) {
    return (await Promise.all(resolved.map(renderDeferred))).flat();
  }
  if (
    !isValidElement<{ children?: ReactNode; [key: string]: unknown }>(resolved)
  ) {
    return [];
  }
  await setImmediate();
  if (typeof resolved.type === "function") {
    const component = resolved.type as (
      props: unknown
    ) => ReactNode | Promise<ReactNode>;
    return renderDeferred(component(resolved.props));
  }
  return [resolved, ...(await renderDeferred(resolved.props.children))];
}

function chatElement(id = "saved-chat") {
  return createElement(ChatPage, { params: Promise.resolve({ id }) });
}

beforeEach(({ expect }) => {
  vi.clearAllMocks();
  mocks.transactions.length = 0;
  mocks.workspace.mockImplementation(async () => requests.getStore() ?? null);
  mocks.cookies.mockResolvedValue({ get: () => undefined });
  mocks.chat.mockImplementation(async ({ id, organizationId }) => {
    const workspace = await requireActiveTransaction(expect);
    expect(organizationId).toBe(workspace.organizationId);
    return {
      id,
      organizationId,
      userId: workspace.user.id,
      visibility: "private",
    };
  });
  mocks.messages.mockImplementation(async ({ organizationId }) => {
    const workspace = await requireActiveTransaction(expect);
    expect(organizationId).toBe(workspace.organizationId);
    return [
      {
        id: `message-${organizationId}`,
        role: "user",
        parts: [{ type: "text", text: "Saved message" }],
      },
    ];
  });
  mocks.billing.mockImplementation(async (organizationId) => {
    const workspace = await requireActiveTransaction(expect);
    expect(organizationId).toBe(workspace.organizationId);
    return null;
  });
  mocks.entitlements.mockImplementation(async (organizationId) => {
    const workspace = await requireActiveTransaction(expect);
    expect(organizationId).toBe(workspace.organizationId);
    return { isPaid: false, agentRunsRemaining: 0, canUseAgentMode: false };
  });
  mocks.platformRole.mockImplementation(async (userId) => {
    const workspace = await requireActiveTransaction(expect);
    expect(userId).toBe(workspace.user.id);
    return null;
  });
});

describe("chat server-component tenant boundaries", () => {
  it("returns both Suspense shells before reading request data", () => {
    const page = ChatPage({ params: Promise.resolve({ id: "saved-chat" }) });
    const layout = ChatLayout({ children: null });

    expect(isValidElement(page)).toBe(true);
    expect(isValidElement(layout)).toBe(true);
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.transactions).toHaveLength(0);
  });

  it("keeps saved-chat reads in the live transaction until the deferred reader resolves", async () => {
    const elements = await requests.run(makeWorkspace("a"), () =>
      renderDeferred(chatElement())
    );
    const chat = elements.find((element) => element.type === "chat-probe");

    expect(chat?.props.id).toBe("saved-chat");
    expect(chat?.props.initialMessages).toEqual([
      {
        id: "message-org-a",
        role: "user",
        parts: [{ type: "text", text: "Saved message" }],
      },
    ]);
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.messages).toHaveBeenCalledTimes(1);
    expect(mocks.transactions).toHaveLength(1);
    expect(mocks.transactions[0].open).toBe(false);
    expect(commanderActiveDb()).toBeNull();
  });

  it("scopes layout and page readers independently without leaking between concurrent tenants", async () => {
    const render = (suffix: string) =>
      requests.run(makeWorkspace(suffix), () =>
        renderDeferred(
          createElement(ChatLayout, null, chatElement(`chat-${suffix}`))
        )
      );
    const results = await Promise.all([render("a"), render("b")]);

    expect(
      results.map(
        (elements) =>
          elements.find((element) => element.type === "chat-probe")?.props.id
      )
    ).toEqual(["chat-a", "chat-b"]);
    expect(mocks.billing).toHaveBeenCalledTimes(2);
    expect(mocks.entitlements).toHaveBeenCalledTimes(2);
    expect(mocks.platformRole).toHaveBeenCalledTimes(2);
    expect(mocks.messages).toHaveBeenCalledTimes(2);
    expect(
      mocks.transactions.map((transaction) => transaction.organizationId).sort()
    ).toEqual(["org-a", "org-a", "org-b", "org-b"]);
    expect(mocks.transactions.every((transaction) => !transaction.open)).toBe(
      true
    );
    expect(commanderActiveDb()).toBeNull();
  });

  it("still redirects an anonymous saved-chat request without reading tenant data", async () => {
    await expect(
      requests.run(null, () => renderDeferred(chatElement()))
    ).rejects.toThrow("redirect:/login");
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.messages).not.toHaveBeenCalled();
    expect(mocks.transactions).toHaveLength(0);
  });

  it("never sends browser parts from a public snapshot to a different member", async () => {
    mocks.chat.mockResolvedValue({
      id: "saved-chat",
      userId: "another-user",
      visibility: "public",
    });
    mocks.messages.mockResolvedValue([
      {
        role: "assistant",
        parts: [{ type: "tool-browserRead", output: { text: "private" } }],
      },
    ]);
    await expect(
      requests.run(makeWorkspace("a"), () => renderDeferred(chatElement()))
    ).rejects.toThrow("not-found");
    expect(mocks.cookies).not.toHaveBeenCalled();
  });

  it("rechecks public access after reading messages", async () => {
    mocks.chat
      .mockResolvedValueOnce({
        id: "saved-chat",
        userId: "another-user",
        visibility: "public",
      })
      .mockResolvedValueOnce({
        id: "saved-chat",
        userId: "another-user",
        visibility: "private",
      });
    await expect(
      requests.run(makeWorkspace("a"), () => renderDeferred(chatElement()))
    ).rejects.toThrow("not-found");
    expect(mocks.messages).toHaveBeenCalledOnce();
    expect(mocks.cookies).not.toHaveBeenCalled();
  });

  it("still refuses another user's private chat before loading its messages", async () => {
    mocks.chat.mockImplementation(async ({ id }) => {
      await requireActiveTransaction(expect);
      return { id, userId: "another-user", visibility: "private" };
    });
    await expect(
      requests.run(makeWorkspace("a"), () => renderDeferred(chatElement()))
    ).rejects.toThrow("not-found");
    expect(mocks.messages).not.toHaveBeenCalled();
    expect(mocks.transactions).toHaveLength(1);
    expect(mocks.transactions[0].open).toBe(false);
    expect(commanderActiveDb()).toBeNull();
  });
});
