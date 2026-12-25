import {
  type ComponentProps,
  isValidElement,
  type ReactElement,
  useEffect,
  useState,
} from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatItem } from "@/components/sidebar-history-item";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
} from "@/components/ui/alert-dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

const mocks = vi.hoisted(() => ({
  organizationId: "qa-workspace-a",
  request: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
}));

vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ organizationId: mocks.organizationId }),
}));

vi.mock("@/hooks/use-chat-visibility", () => ({
  useChatVisibility: () => ({
    visibilityType: "private",
    setVisibilityType: mocks.request,
  }),
}));

type Props = ComponentProps<typeof ChatItem>;
type Tree = ReactElement<Record<string, unknown>>;
let pending: unknown;

function elements(node: unknown): Tree[] {
  if (Array.isArray(node)) {
    return node.flatMap(elements);
  }
  if (!isValidElement<Record<string, unknown>>(node)) {
    return [];
  }
  return [node, ...elements(node.props.children)];
}

function render(isArabic = false, chatId = "qa-chat-a") {
  const tree = elements(
    ChatItem.type({
      chat: {
        id: chatId,
        title: "Synthetic QA",
        visibility: "private",
      } as Props["chat"],
      isActive: true,
      isArabic,
      onDelete: vi.fn(),
      setOpenMobile: vi.fn(),
    })
  );
  const menu = tree.filter((node) => node.type === DropdownMenuItem);
  const dialog = tree.find((node) => node.type === AlertDialog);
  const action = tree.find((node) => node.type === AlertDialogAction);
  const content = tree.find((node) => node.type === AlertDialogContent);
  if (!(dialog && action && content && menu.length === 3)) {
    throw new Error("Expected sidebar actions and confirmation");
  }
  return {
    private: menu[0].props.onSelect as () => void,
    public: menu[1].props.onSelect as () => void,
    confirm: action.props.onClick as () => void,
    dismiss: dialog.props.onOpenChange as (open: boolean) => void,
    open: dialog.props.open,
    dir: content.props.dir,
  };
}

beforeEach(() => {
  pending = null;
  mocks.organizationId = "qa-workspace-a";
  mocks.request.mockClear();
  vi.mocked(useState).mockImplementation((() => [
    pending,
    (value: unknown) => {
      pending = typeof value === "function" ? value(pending) : value;
    },
  ]) as typeof useState);
  vi.mocked(useEffect).mockImplementation((effect) => {
    effect();
  });
});

// Component callback tests with mocked hooks; actual Radix focus/keyboard
// interaction is still a browser acceptance test.
describe("sidebar conversation sharing", () => {
  it.each([false, true])(
    "requires a separate explicit confirmation (Arabic=%s)",
    (ar) => {
      render(ar).public();
      expect(mocks.request).not.toHaveBeenCalled();
      const dialog = render(ar);
      expect(dialog.open).toBe(true);
      expect(dialog.dir).toBe(ar ? "rtl" : "ltr");
      dialog.confirm();
      expect(mocks.request.mock.calls).toEqual([["public"]]);
      expect(render(ar).open).toBe(false);
    }
  );

  it("dismisses without public dispatch; private remains directly selectable", () => {
    render().public();
    render().dismiss(false);
    expect(render().open).toBe(false);
    render().confirm();
    expect(mocks.request).not.toHaveBeenCalled();
    render().private();
    expect(mocks.request.mock.calls).toEqual([["private"]]);
  });

  it("invalidates pending confirmation when the workspace changes", () => {
    render().public();
    mocks.organizationId = "qa-workspace-b";
    const after = render();
    expect(after.open).toBe(false);
    after.confirm();
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.organizationId = "qa-workspace-a";
    expect(render().open).toBe(false);
  });

  it("invalidates pending confirmation when the chat changes", () => {
    render().public();
    const after = render(false, "qa-chat-b");
    expect(after.open).toBe(false);
    after.confirm();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(render().open).toBe(false);
  });
});
