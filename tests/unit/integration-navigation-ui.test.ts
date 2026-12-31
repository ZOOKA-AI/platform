import {
  type ComponentProps,
  createElement,
  type EffectCallback,
  type ReactElement,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CommandProps = Omit<ComponentProps<"div">, "onSelect"> & {
  "data-href"?: string;
  onSelect?: () => void;
  value?: string;
};

const mocks = vi.hoisted(() => ({
  lang: "en" as "ar" | "en",
  push: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  getItem: vi.fn(),
  setItem: vi.fn(),
  commands: [] as CommandProps[],
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => createElement("a", props),
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({
    lang: mocks.lang,
    canUseAgentMode: false,
    isGuest: false,
  }),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) =>
    createElement("button", { type: "button", ...props }),
}));
vi.mock("@/components/ui/command", () => {
  const Container = ({ children }: { children?: ReactNode }) =>
    createElement("div", {}, children);
  return {
    CommandDialog: ({
      open,
      children,
      dir,
    }: {
      open: boolean;
      children?: ReactNode;
      dir?: string;
    }) =>
      open
        ? createElement(
            "section",
            { "data-testid": "navigation-dialog", dir },
            children
          )
        : null,
    CommandEmpty: Container,
    CommandGroup: Container,
    CommandInput: (props: ComponentProps<"input">) =>
      createElement("input", props),
    CommandItem: ({ onSelect, value: _value, ...props }: CommandProps) => {
      mocks.commands.push({ ...props, onSelect });
      return createElement("div", props);
    },
    CommandList: Container,
  };
});

import { WorkspaceLauncher } from "@/components/workspace-launcher";
import { WorkspaceNavigationSearch } from "@/components/workspace-navigation-search";

let states: unknown[];
let cursor: number;
let effects: EffectCallback[];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.lang = "en";
  mocks.commands = [];
  states = [];
  cursor = 0;
  effects = [];
  vi.stubGlobal("window", {
    addEventListener: mocks.addEventListener,
    removeEventListener: mocks.removeEventListener,
  });
  vi.stubGlobal("localStorage", {
    getItem: mocks.getItem,
    setItem: mocks.setItem,
  });
  vi.mocked(useState).mockImplementation(((initial?: unknown) => {
    const index = cursor++;
    if (!(index in states)) {
      states[index] = typeof initial === "function" ? initial() : initial;
    }
    return [
      states[index],
      (value: unknown) => {
        states[index] =
          typeof value === "function" ? value(states[index]) : value;
      },
    ];
  }) as typeof useState);
  vi.mocked(useEffect).mockImplementation((effect) => {
    effects.push(effect);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function render(element: ReactElement) {
  cursor = 0;
  effects = [];
  mocks.commands = [];
  return renderToStaticMarkup(element);
}

describe("canonical Integrations navigation interactions", () => {
  it.each([
    { lang: "ar", ctrlKey: true, metaKey: false },
    { lang: "en", ctrlKey: false, metaKey: true },
  ] as const)(
    "keeps the keyboard search and one selectable Integrations destination in $lang",
    ({ lang, ctrlKey, metaKey }) => {
      mocks.lang = lang;
      const onNavigate = vi.fn();
      const element = createElement(WorkspaceNavigationSearch, {
        isPlatformAdmin: false,
        role: "member",
        workAssistantHref: "/workspace/agent",
        onNavigate,
      });
      expect(render(element)).not.toContain('data-testid="navigation-dialog"');
      const cleanup = effects[0]();
      const shortcut = mocks.addEventListener.mock.calls.find(
        ([event]) => event === "keydown"
      )?.[1] as (event: KeyboardEvent) => void;
      expect(shortcut).toBeTypeOf("function");
      const event = {
        key: "k",
        ctrlKey,
        metaKey,
        defaultPrevented: false,
        preventDefault: vi.fn(),
      };
      shortcut(event as unknown as KeyboardEvent);
      expect(event.preventDefault).toHaveBeenCalledOnce();
      expect(render(element)).toContain(
        `data-testid="navigation-dialog" dir="${lang === "ar" ? "rtl" : "ltr"}"`
      );
      const integrationResults = mocks.commands.filter(
        (item) =>
          item["data-href"] === "/settings/integrations" ||
          item["data-href"] === "/workspace/integrations"
      );
      expect(integrationResults).toHaveLength(1);
      integrationResults[0].onSelect?.();
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
        "/settings/integrations"
      );
      expect(onNavigate).toHaveBeenCalledOnce();
      expect(render(element)).not.toContain('data-testid="navigation-dialog"');
      if (typeof cleanup === "function") {
        cleanup();
      }
      expect(mocks.removeEventListener).toHaveBeenCalledExactlyOnceWith(
        "keydown",
        shortcut
      );
    }
  );

  it.each(["ar", "en"] as const)(
    "retains a saved legacy integration pin once, its order and unrelated shortcuts in %s",
    (lang) => {
      const storageKey = "zooka:pinned-tools:fixture-user:fixture-workspace";
      mocks.getItem.mockReturnValue(
        JSON.stringify([
          "projects",
          "integrations-hub",
          "skills",
          "integrations",
        ])
      );
      const element = createElement(WorkspaceLauncher, {
        isPlatformAdmin: false,
        lang,
        role: "member",
        storageKey,
      });
      render(element);
      effects[0]();
      expect(mocks.getItem).toHaveBeenCalledExactlyOnceWith(storageKey);
      const html = render(element);
      const tools = [
        ...html.matchAll(/<li[^>]*data-tool="([^"]+)"[^>]*>[\s\S]*?<\/li>/g),
      ];
      expect(tools.slice(0, 3).map((match) => match[1])).toEqual([
        "projects",
        "integrations",
        "skills",
      ]);
      const integrations = tools.filter((match) => match[1] === "integrations");
      expect(integrations).toHaveLength(1);
      expect(integrations[0][0]).toContain('href="/settings/integrations"');
      expect(integrations[0][0]).toContain('aria-pressed="true"');
      expect(html).not.toContain('data-tool="integrations-hub"');
      expect(html).not.toContain('href="/workspace/integrations"');
      expect(mocks.setItem).not.toHaveBeenCalled();
    }
  );
});
