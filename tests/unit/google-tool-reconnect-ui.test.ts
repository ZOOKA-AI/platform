import {
  Children,
  type ComponentProps,
  createElement,
  isValidElement,
  type MouseEvent,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";

const m = vi.hoisted(() => ({ lang: "en" as "ar" | "en", fetch: vi.fn() }));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ lang: m.lang, canUseAgentMode: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ToolExecutionCard } from "@/components/agent/tool-execution-card";
import { GoogleDriveConnectionControl } from "@/components/google-drive-connection-control";
import {
  rememberLastUserMessage,
  takePendingTask,
} from "@/lib/agent/pending-task";

const chatId = "pending-123";
const direct =
  "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fstale-chat";

function reconnectLink(node: ReactNode): ComponentProps<"a"> | null {
  for (const child of Children.toArray(node)) {
    if (
      !isValidElement<ComponentProps<"a"> & { "data-testid"?: string }>(child)
    ) {
      continue;
    }
    if (child.type === "a" && child.props["data-testid"] === "tool-reconnect") {
      return child.props;
    }
    const found = reconnectLink(child.props.children);
    if (found) {
      return found;
    }
  }
  return null;
}

function card({
  tool = "testConnectorConnection",
  providerId,
  input,
  url = direct,
}: {
  tool?: string;
  providerId?: string;
  input?: unknown;
  url?: string;
} = {}) {
  const tree = ToolExecutionCard({
    chatId,
    part: {
      type: `tool-${tool}`,
      toolCallId: "call-1",
      state: "output-available",
      input,
      output: {
        ok: false,
        state: "AUTH_EXPIRED",
        providerId,
        reauthorizeUrl: url,
      },
    },
    isReadonly: false,
    addToolApprovalResponse: vi.fn(),
  });
  return { html: renderToStaticMarkup(tree), link: reconnectLink(tree) };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.lang = "en";
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    location: {
      origin: "https://preview.example",
      pathname: `/chat/${chatId}`,
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("Google reconnection from the actual Chat tool card", () => {
  it.each(["gmail", "google_drive", "google_calendar"] as const)(
    "opens personal permission choices for %s and keeps the actual originating Chat",
    (providerId) => {
      rememberLastUserMessage(chatId, "Read my Google data");
      const { html, link } = card({ providerId });
      expect(link?.href).toBe(
        `/settings/integrations?advanced=${providerId}&returnTo=%2Fchat%2F${chatId}#connector-settings`
      );
      expect(html).toContain("does not grant other members access");
      expect(html).toContain("Review Google permissions");
      expect(html).not.toContain(
        'href="/api/integrations/google-drive/connect'
      );
      expect(takePendingTask(chatId, "google_drive")).toBeNull();
      link?.onClick?.({
        defaultPrevented: false,
      } as MouseEvent<HTMLAnchorElement>);
      expect(takePendingTask(chatId, "google_drive")).toMatchObject({
        requestedProvider: providerId,
        text: "Read my Google data",
      });

      const destination = new URL(
        requireTestValue(requireTestValue(link).href),
        "https://preview.example"
      );
      const settings = renderToStaticMarkup(
        createElement(GoogleDriveConnectionControl, {
          configured: true,
          connected: false,
          canManage: true,
          lang: "en",
          requestedProvider: destination.searchParams.get(
            "advanced"
          ) as typeof providerId,
          returnTo: destination.searchParams.get("returnTo"),
        })
      );
      const primary = settings.match(
        /<a\b[^>]*data-testid="google-drive-connect"[^>]*>/
      )?.[0];
      expect(primary).toContain(`product=${providerId.replace("google_", "")}`);
      if (providerId === "google_calendar") {
        expect(primary).not.toContain("access=read");
        expect(settings).not.toContain("Connect with read-only access");
      } else {
        expect(primary).toContain("access=read");
        expect(
          settings.includes('data-testid="google-drive-connect-full"')
        ).toBe(providerId === "gmail");
      }
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    { tool: "readGmailMessage", provider: "gmail" },
    { tool: "searchDrive", provider: "google_drive" },
    { tool: "listCalendarEvents", provider: "google_calendar" },
  ])(
    "recovers the native $tool product without a provider in the result",
    ({ tool, provider }) => {
      const { link } = card({
        tool,
        url: "/api/integrations/google-drive/connect",
      });
      expect(link?.href).toBe(
        `/settings/integrations?advanced=${provider}&returnTo=%2Fchat%2F${chatId}#connector-settings`
      );
    }
  );

  it("keeps the requested input product when a generic probe result omits it", () => {
    const { link } = card({ input: { providerId: "Google Mail" } });
    expect(link?.href).toContain("advanced=gmail&");
  });

  it.each(["sendGmailMessage", "createCalendarEvent"])(
    "explains the full permission needed by %s without automatically selecting it",
    (tool) => {
      const { html, link } = card({ tool });
      expect(link?.href).toMatch(/^\/settings\/integrations\?/);
      expect(html).toContain(
        "This action needs the product’s write permission shown in settings"
      );
      expect(html).toContain("your approval for each action");
      expect(html).toContain("paid plan");
      expect(html).not.toContain(
        'href="/api/integrations/google-drive/connect'
      );
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it("does not guess a Google product or save a replay when a result has no product identity", () => {
    rememberLastUserMessage(chatId, "My task");
    const { link } = card();
    expect(link?.href).toBe(
      `/settings/integrations?returnTo=%2Fchat%2F${chatId}#connector-settings`
    );
    link?.onClick?.({
      defaultPrevented: false,
    } as MouseEvent<HTMLAnchorElement>);
    expect(takePendingTask(chatId, "google_drive")).toBeNull();
  });

  it("does not save a pending task when the reconnection click is cancelled", () => {
    rememberLastUserMessage(chatId, "My task");
    card({ providerId: "gmail" }).link?.onClick?.({
      defaultPrevented: true,
    } as MouseEvent<HTMLAnchorElement>);
    expect(takePendingTask(chatId, "google_drive")).toBeNull();
  });

  it("rejects external destinations and keeps unrelated connector behavior", () => {
    expect(
      card({ providerId: "gmail", url: "https://other.example/connect" }).link
    ).toBeNull();
    const github =
      "/api/integrations/github/connect?returnTo=%2Fchat%2Fpending-123";
    const { html, link } = card({ providerId: "github", url: github });
    expect(link?.href).toBe(github);
    expect(html).not.toContain('data-testid="google-workspace-disclosure"');
  });

  it("renders the permission review and write requirement in Arabic", () => {
    m.lang = "ar";
    const { html } = card({ tool: "sendGmailMessage" });
    expect(html).toContain("مراجعة صلاحيات Google");
    expect(html).toContain(
      "يتطلب هذا الإجراء صلاحية الكتابة للمنتج الموضّح في الإعدادات"
    );
  });
});
