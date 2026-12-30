import { act, createElement, Suspense } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readChatVisibility, updateChatVisibility } from "@/app/(chat)/actions";
import type { VisibilityType } from "@/components/visibility-selector";
import {
  useActiveChatVisibility,
  useChatVisibility,
} from "@/hooks/use-chat-visibility";
import { createClientComponentRoot } from "../support/client-component-dom";

vi.mock("@/app/(chat)/actions", () => ({
  readChatVisibility: vi.fn(),
  updateChatVisibility: vi.fn(),
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ lang: "en", organizationId: "org" }),
}));
vi.mock("@/components/sidebar-history", () => ({
  getChatHistoryPaginationKey: () => "history",
}));

let root: Awaited<ReturnType<typeof createClientComponentRoot>>;
let active: ReturnType<typeof useActiveChatVisibility>;
let sidebar: ReturnType<typeof useChatVisibility>;

const pending = Promise.withResolvers<never>().promise;
function Conversation(props: {
  initial: VisibilityType;
  saved: boolean;
  hidden?: boolean;
}) {
  active = useActiveChatVisibility({
    chatId: "chat",
    initialVisibilityType: props.initial,
    saved: props.saved,
  });
  sidebar = useChatVisibility({
    chatId: "chat",
    initialVisibilityType: "private",
  });
  if (props.hidden) {
    throw pending;
  }
  return null;
}

async function open(
  key: string,
  initial: VisibilityType,
  saved = true,
  hidden = false
) {
  await root.render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map() } },
      createElement(
        Suspense,
        { fallback: null },
        createElement(Conversation, { key, initial, saved, hidden })
      )
    )
  );
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(readChatVisibility).mockResolvedValue(null);
  vi.mocked(updateChatVisibility).mockImplementation(
    async ({ visibility }) => visibility
  );
  root = await createClientComponentRoot();
  Object.defineProperty(window, "location", { value: { pathname: "/" } });
});
afterEach(async () => {
  await root.unmount();
  vi.unstubAllGlobals();
});

it.each(["private", "public"] as const)(
  "reconciles a saved %s chat with both subscribers on return",
  async (initial) => {
    const other = initial === "public" ? "private" : "public";
    await open("first", initial);
    expect(active.visibilityType).toBe(initial);
    await open("return", other);
    expect(active.visibilityType).toBe(other);
    expect(sidebar.visibilityType).toBe(other);
    await open("return", initial);
    expect(active.visibilityType).toBe(initial);
    expect(sidebar.visibilityType).toBe(initial);
  }
);

it("keeps a draft's confirmed choice through a remount until the saved snapshot arrives", async () => {
  await open("first", "private", false);
  await act(async () => {
    await active.setVisibilityType("public");
  });
  await open("second", "private", false);
  expect(active.visibilityType).toBe("public");
  await open("saved", "private", true);
  expect(active.visibilityType).toBe("private");
  expect(sidebar.visibilityType).toBe("private");
});

// Suspense, like Activity in the App Router, reconnects layout effects
// while retaining both the component state and its original props.
it.each(["private", "public"] as const)(
  "preserves a newer confirmed change when restoring a hidden %s page",
  async (initial) => {
    const next = initial === "public" ? "private" : "public";
    window.location.pathname = "/chat/chat";
    await open("saved", initial);
    await act(async () => {
      await active.setVisibilityType(next);
    });
    expect(active.visibilityType).toBe(next);
    expect(updateChatVisibility).toHaveBeenCalledOnce();
    await open("saved", initial, true, true);
    vi.mocked(readChatVisibility).mockRejectedValueOnce(new Error("offline"));
    await open("saved", initial);
    expect(active.visibilityType).toBe(next);
    expect(sidebar.visibilityType).toBe(next);
    expect(readChatVisibility).toHaveBeenCalledOnce();
    await open("saved", initial, true, true);
    vi.mocked(readChatVisibility).mockResolvedValueOnce(initial);
    await open("saved", initial);
    expect(active.visibilityType).toBe(initial);
    expect(sidebar.visibilityType).toBe(initial);
  }
);

it("does not replay a late restore read over a confirmed privacy change", async () => {
  window.location.pathname = "/chat/chat";
  const deferred = Promise.withResolvers<VisibilityType>();
  await open("saved", "public");
  await open("saved", "public", true, true);
  vi.mocked(readChatVisibility).mockReturnValueOnce(deferred.promise);
  await open("saved", "public");
  expect(readChatVisibility).toHaveBeenCalledOnce();
  await act(async () => {
    await active.setVisibilityType("private");
  });
  await act(async () => {
    deferred.resolve("public");
    await deferred.promise;
  });
  expect(active.visibilityType).toBe("private");
  expect(sidebar.visibilityType).toBe("private");
});
