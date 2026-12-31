import {
  Children,
  type ComponentProps,
  createElement,
  isValidElement,
  type MouseEvent,
  type ReactNode,
  useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ButtonProps = ComponentProps<"button">;
type CapturedButtonProps = ButtonProps & { variant?: string };
const m = vi.hoisted(() => ({
  lang: "en" as "ar" | "en",
  assign: vi.fn(),
  buttons: [] as CapturedButtonProps[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: vi.fn(),
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({
    lang: m.lang,
    isGuest: false,
    canConnectIntegrations: true,
    canUseAgentMode: false,
    hasAgentPlan: false,
  }),
}));
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => createElement("a", props),
}));
vi.mock("@/components/connector-logo", () => ({ ConnectorLogo: () => null }));
vi.mock("@/components/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/token-connection-control", () => ({
  TokenConnectionControl: () => null,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    asChild,
    variant,
    size: _size,
    ...props
  }: ButtonProps & { asChild?: boolean; variant?: string; size?: string }) => {
    if (asChild) {
      return props.children;
    }
    m.buttons.push({ ...props, variant });
    return createElement("button", { type: "button", ...props });
  },
}));
vi.mock("@/components/ui/dialog", () => {
  const Container = ({ children }: { children?: ReactNode }) =>
    createElement("div", {}, children);
  return {
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
      open ? children : null,
    DialogContent: Container,
    DialogDescription: Container,
    DialogFooter: Container,
    DialogHeader: Container,
    DialogTitle: Container,
  };
});

import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";
import {
  rememberLastUserMessage,
  takePendingTask,
} from "@/lib/agent/pending-task";

function payload(product: "gmail" | "google_calendar") {
  const connectUrl = `/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fpending-123&product=${product === "gmail" ? "gmail" : "calendar"}`;
  return {
    canTest: true,
    displayedOrganizationId: "ed2680d4-809f-4ac7-9295-0262ac307842",
    stored: { connected: [], needsReconnect: [] },
    plans: [
      {
        providerId: product,
        name: product === "gmail" ? "Gmail" : "Google Calendar",
        method: "oauth",
        action: "consent",
        connectUrl,
        readOnlyConnectUrl:
          product === "gmail" ? `${connectUrl}&access=read` : null,
        scopes: [],
        readOnlyNote: null,
        needsPastedSecret: false,
      },
    ],
    upcoming: [],
    templates: { n8n: {}, mcp: {} },
  };
}

let states: unknown[];
let cursor: number;
beforeEach(() => {
  vi.clearAllMocks();
  m.lang = "en";
  states = [payload("gmail")];
  cursor = 0;
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    location: { assign: m.assign },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.mocked(useState).mockImplementation(((initial: unknown) => {
    const index = cursor++;
    if (!(index in states)) {
      states[index] = initial;
    }
    return [
      states[index],
      (value: unknown) => {
        states[index] =
          typeof value === "function" ? value(states[index]) : value;
      },
    ];
  }) as typeof useState);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function render() {
  cursor = 0;
  m.buttons = [];
  return renderToStaticMarkup(
    createElement(SmartConnectCenter, { chatId: "pending-123" })
  );
}
function textOf(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      return isValidElement<{ children?: ReactNode }>(child)
        ? textOf(child.props.children)
        : "";
    })
    .join("");
}
function button(label: string) {
  return m.buttons.find((item) => textOf(item.children) === label);
}

describe("Google consent choices on the actual Free connector UI", () => {
  it.each(["ar", "en"] as const)(
    "opens the personal disclosure before either OAuth handoff (%s)",
    (lang) => {
      m.lang = lang;
      rememberLastUserMessage("pending-123", "Read my Gmail");
      render();
      button(lang === "ar" ? "ربط" : "Connect")?.onClick?.({
        currentTarget: {},
      } as MouseEvent<HTMLButtonElement>);
      const disclosure = render();
      expect(disclosure).toContain('data-testid="google-workspace-disclosure"');
      expect(disclosure).toContain(
        lang === "ar"
          ? "لا يمنح هذا الربط أعضاء آخرين"
          : "does not grant other members access"
      );
      expect(disclosure).toContain(
        lang === "ar" ? "مزوّد نموذج الذكاء الاصطناعي" : "AI model provider"
      );
      expect(m.assign).not.toHaveBeenCalled();
      expect(takePendingTask("pending-123", "google_drive")).toBeNull();
      const read = button(lang === "ar" ? "قراءة فقط" : "Read only");
      expect(read).toBeDefined();
      expect(read?.variant).toBe("default");
      const full = button(
        lang === "ar"
          ? "متابعة بالقراءة والإرسال"
          : "Continue with read and send access"
      );
      expect(full?.variant).toBe("outline");
      read?.onClick?.({} as MouseEvent<HTMLButtonElement>);
      expect(m.assign).toHaveBeenCalledExactlyOnceWith(
        "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fpending-123&product=gmail&access=read"
      );
      expect(takePendingTask("pending-123", "google_drive")).toMatchObject({
        requestedProvider: "gmail",
        text: "Read my Gmail",
      });
    }
  );

  it("keeps Calendar's full-scope choice explicit and retains Calendar as the requested product", () => {
    states[0] = payload("google_calendar");
    rememberLastUserMessage("pending-123", "Read my calendar");
    render();
    button("Connect")?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    const disclosure = render();
    expect(disclosure).toContain(
      "view, create, edit, and delete Google Calendar events"
    );
    expect(disclosure).not.toContain("read Gmail messages and Drive files");
    expect(button("Read only")).toBeUndefined();
    expect(m.assign).not.toHaveBeenCalled();
    const proceed = button("Continue to consent screen");
    expect(proceed).toBeDefined();
    proceed?.onClick?.({} as MouseEvent<HTMLButtonElement>);
    expect(m.assign).toHaveBeenCalledExactlyOnceWith(
      "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fpending-123&product=calendar"
    );
    expect(takePendingTask("pending-123", "google_drive")).toMatchObject({
      requestedProvider: "google_calendar",
    });
  });

  it("requests the full Google grant only after its explicitly labelled choice", () => {
    rememberLastUserMessage("pending-123", "Connect my Gmail");
    render();
    button("Connect")?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    render();
    expect(m.assign).not.toHaveBeenCalled();
    button("Continue with read and send access")?.onClick?.(
      {} as MouseEvent<HTMLButtonElement>
    );
    expect(m.assign).toHaveBeenCalledExactlyOnceWith(
      "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fpending-123&product=gmail"
    );
    expect(
      takePendingTask("pending-123", "google_drive")?.requestedProvider
    ).toBe("gmail");
  });

  it.each([
    "?product=calendar&access=read",
    "?product=gmail&product=drive",
    "?product=drive&access=read",
    "?product=gmail#fragment",
  ])("blocks invalid or mismatched consent before navigation: %s", (suffix) => {
    const data = payload("gmail");
    data.plans[0].connectUrl = `/api/integrations/google-drive/connect${suffix}`;
    states[0] = data;
    rememberLastUserMessage("pending-123", "Read my Gmail");
    render();
    button("Connect")?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    expect(m.assign).not.toHaveBeenCalled();
    expect(takePendingTask("pending-123", "google_drive")).toBeNull();
    expect(render()).not.toContain('data-testid="google-workspace-disclosure"');
  });

  it("keeps a configured non-Google handoff direct", () => {
    const data = payload("gmail");
    const githubUrl =
      "/api/integrations/github/connect?returnTo=%2Fchat%2Fpending-123";
    states[0] = {
      ...data,
      plans: [
        {
          ...data.plans[0],
          providerId: "github",
          name: "GitHub",
          connectUrl: githubUrl,
          readOnlyConnectUrl: null,
        },
      ],
    };
    render();
    const connect = button("Connect");
    expect(connect).toBeDefined();
    expect(m.assign).not.toHaveBeenCalled();
    connect?.onClick?.({ currentTarget: {} } as MouseEvent<HTMLButtonElement>);
    expect(m.assign).toHaveBeenCalledExactlyOnceWith(githubUrl);
    expect(render()).not.toContain('data-testid="google-workspace-disclosure"');
  });

  it("does not navigate when the read-only button points at a full grant", () => {
    const data = payload("gmail");
    data.plans[0].readOnlyConnectUrl = `${data.plans[0].connectUrl}&access=full`;
    states[0] = data;
    rememberLastUserMessage("pending-123", "Read my Gmail");
    render();
    button("Connect")?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    render();
    const read = button("Read only");
    expect(read).toBeDefined();
    read?.onClick?.({} as MouseEvent<HTMLButtonElement>);
    expect(m.assign).not.toHaveBeenCalled();
    expect(takePendingTask("pending-123", "google_drive")).toBeNull();
  });
});
