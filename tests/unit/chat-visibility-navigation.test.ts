import { act, createElement } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

function Conversation(props: { initial: VisibilityType; saved: boolean }) {
  active = useActiveChatVisibility({
    chatId: "chat",
    initialVisibilityType: props.initial,
    saved: props.saved,
  });
  sidebar = useChatVisibility({
    chatId: "chat",
    initialVisibilityType: "private",
  });
  return null;
}

async function open(key: string, initial: VisibilityType, saved = true) {
  await root.render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map() } },
      createElement(Conversation, { key, initial, saved })
    )
  );
}

beforeEach(async () => {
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
