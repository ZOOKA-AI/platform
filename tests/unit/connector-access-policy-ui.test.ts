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
const mocks = vi.hoisted(() => ({
  billing: {
    canConnectIntegrations: true,
    canUseAgentMode: false,
    hasAgentPlan: false,
    isGuest: false,
    lang: "en" as "ar" | "en",
  },
  assign: vi.fn(),
  buttons: [] as ButtonProps[],
  tokenControl: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => mocks.billing,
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
  TokenConnectionControl: (props: Record<string, unknown>) => {
    mocks.tokenControl(props);
    return createElement("div", {
      "data-testid": "existing-token-control",
    });
  },
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    asChild,
    variant: _variant,
    size: _size,
    ...props
  }: ButtonProps & { asChild?: boolean; variant?: string; size?: string }) => {
    if (asChild) {
      return props.children;
    }
    mocks.buttons.push(props);
    return createElement("button", { type: "button", ...props });
  },
}));
vi.mock("@/components/ui/dialog", () => {
  const Container = ({ children }: { children?: ReactNode }) =>
    createElement("div", {}, children);
  return {
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? children : null,
    DialogContent: Container,
    DialogDescription: Container,
    DialogFooter: Container,
    DialogHeader: Container,
    DialogTitle: Container,
  };
});

import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";

function payload() {
  return {
    canTest: true,
    displayedOrganizationId: "ed2680d4-809f-4ac7-9295-0262ac307842",
    stored: { connected: [] as string[], needsReconnect: [] as string[] },
    plans: [
      {
        providerId: "github",
        name: "GitHub",
        nameAr: "GitHub",
        method: "oauth",
        action: "consent",
        connectUrl: "/api/integrations/github/connect",
        readOnlyConnectUrl: null,
        scopes: [],
        readOnlyNote: null,
        needsPastedSecret: false,
      },
      {
        providerId: "whatsapp",
        name: "WhatsApp",
        nameAr: "واتساب",
        method: "api_key",
        action: "token",
        connectUrl: "/settings/integrations?advanced=whatsapp",
        readOnlyConnectUrl: null,
        scopes: [],
        readOnlyNote: null,
        needsPastedSecret: true,
      },
    ],
    upcoming: [
      {
        providerId: "upcoming-provider",
        name: "Upcoming service",
        nameAr: "خدمة قادمة",
      },
    ],
    templates: { n8n: {}, mcp: {} },
  };
}

let data: ReturnType<typeof payload>;
let states: unknown[];
let cursor: number;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks.billing, {
    canConnectIntegrations: true,
    canUseAgentMode: false,
    hasAgentPlan: false,
    isGuest: false,
    lang: "en",
  });
  data = payload();
  states = [data];
  cursor = 0;
  mocks.buttons = [];
  vi.stubGlobal("window", { location: { assign: mocks.assign } });
  vi.mocked(useState).mockImplementation(((initial?: unknown) => {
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

function render(props: ComponentProps<typeof SmartConnectCenter> = {}) {
  cursor = 0;
  mocks.buttons = [];
  return renderToStaticMarkup(createElement(SmartConnectCenter, props));
}

function buttonText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      return isValidElement<{ children?: ReactNode }>(child)
        ? buttonText(child.props.children)
        : "";
    })
    .join("");
}

function setupButton(label: string) {
  return mocks.buttons.find((props) => buttonText(props.children) === label);
}

// Real directory rendering and setup handlers with an isolated server payload.
// No credential, provider request, browser session or paid action is used.
describe("Free connector connection policy in the UI", () => {
  it.each(["ar", "en"] as const)(
    "lets an authorized Free user start the existing connection flow (%s)",
    (lang) => {
      mocks.billing.lang = lang;
      const html = render();
      expect(html).toContain(lang === "ar" ? 'dir="rtl"' : 'dir="ltr"');
      expect(html).toContain(
        lang === "ar"
          ? "المحادثة تقرأ بياناتها فقط في كل الخطط"
          : "Chat only reads their data on every plan"
      );
      expect(html).toContain(
        lang === "ar" ? "ترقية لتشغيل الوكيل" : "Upgrade for Agent actions"
      );
      const connect = setupButton(lang === "ar" ? "ربط" : "Connect");
      expect(connect).toBeDefined();
      connect?.onClick?.({
        currentTarget: {},
      } as MouseEvent<HTMLButtonElement>);
      expect(mocks.assign).toHaveBeenCalledExactlyOnceWith(
        "/api/integrations/github/connect"
      );
      expect(mocks.billing.canUseAgentMode).toBe(false);
    }
  );

  it("opens the existing token control for an authorized Free user", () => {
    render();
    setupButton("Connection options")?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    const html = render();
    expect(html).toContain('data-testid="existing-token-control"');
    expect(mocks.tokenControl).toHaveBeenCalledWith(
      expect.objectContaining({
        canConnect: true,
        canManage: true,
        provider: "whatsapp",
      })
    );
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it("keeps the originating chat when an advanced connector opens its setup page", () => {
    data.plans = [
      {
        ...data.plans[1],
        providerId: "n8n",
        name: "n8n",
        nameAr: "n8n",
        method: "webhook",
        action: "advanced",
      },
    ];
    render({ chatId: "pending-task" });
    const setup = setupButton("Open setup guide");
    expect(setup).toBeDefined();
    setup?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith(
      "/settings/integrations?advanced=n8n&returnTo=%2Fchat%2Fpending-task#connector-settings"
    );
  });

  it("offers to continue the existing chat only after a personal token connection succeeds", () => {
    render({ chatId: "pending-task" });
    setupButton("Connection options")?.onClick?.({
      currentTarget: {},
    } as MouseEvent<HTMLButtonElement>);
    render({ chatId: "pending-task" });
    expect(setupButton("Continue your request in chat")).toBeUndefined();
    const callback = mocks.tokenControl.mock.calls.at(-1)?.[0]
      .onConnectionChange as (connected: boolean) => void;
    callback(true);
    render({ chatId: "pending-task" });
    expect(mocks.assign).not.toHaveBeenCalled();
    setupButton("Continue your request in chat")?.onClick?.(
      {} as MouseEvent<HTMLButtonElement>
    );
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith(
      "/chat/pending-task?connected=whatsapp"
    );
  });

  it("honors a server refusal to manage personal connections", () => {
    data.canTest = false;
    const html = render();
    expect(html).toContain("Sign in to connect and manage your own accounts.");
    expect(setupButton("Connect")).toBeUndefined();
    expect(setupButton("Connection options")).toBeUndefined();
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it("keeps a guest blocked even when a connection flag is present", () => {
    mocks.billing.isGuest = true;
    const html = render({ canConnectIntegrations: true });
    expect(setupButton("Connect")).toBeUndefined();
    expect(html).not.toContain("Upgrade for Agent actions");
  });

  it("honors a server connection denial even for a paid workspace", () => {
    mocks.billing.hasAgentPlan = true;
    const html = render({ canConnectIntegrations: false });
    expect(setupButton("Connect")).toBeUndefined();
    expect(html).toContain(
      "Connections are unavailable for this workspace right now."
    );
    expect(html).not.toContain("Upgrade for Agent actions");
  });

  it("does not block connections when a paid workspace has no Agent runs left", () => {
    mocks.billing.hasAgentPlan = true;
    mocks.billing.canUseAgentMode = false;
    const html = render();
    expect(setupButton("Connect")).toBeDefined();
    expect(html).not.toContain("Upgrade for Agent actions");
  });

  it("keeps upcoming providers without a connect button or readiness claim", () => {
    const html = render();
    const upcoming = html.match(
      /<section aria-label="Coming soon">[\s\S]*?<\/section>/
    )?.[0];
    expect(upcoming).toContain("Upcoming service");
    expect(upcoming).not.toContain("<button");
    expect(upcoming).not.toContain("VERIFIED");
  });
});
