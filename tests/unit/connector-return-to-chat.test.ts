import { NextResponse } from "next/server";
import { type ComponentProps, createElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  links: [] as ComponentProps<"a">[],
  fetch: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => {
    m.links.push(props);
    return createElement("a", props);
  },
}));

import { ConnectorReturnToChat } from "@/components/connector-return-to-chat";
import {
  rememberLastUserMessage,
  takePendingTask,
} from "@/lib/agent/pending-task";
import {
  applyReturnTo,
  RETURN_TO_COOKIE,
  rememberReturnTo,
} from "@/lib/integrations/oauth/return-to";
import {
  connectorSettingsHref,
  safeReturnPath,
} from "@/lib/integrations/settings-link";

beforeEach(() => {
  vi.clearAllMocks();
  m.links = [];
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("advanced personal connection return to Chat", () => {
  it.each(["ar", "en"] as const)(
    "keeps the request only on an explicit return click (%s)",
    (lang) => {
      rememberLastUserMessage("pending-123", "Read my personal workflows");
      const html = renderToStaticMarkup(
        createElement(ConnectorReturnToChat, {
          returnTo: "/chat/pending-123",
          providerId: "n8n",
          lang,
        })
      );
      expect(html).toContain(lang === "ar" ? 'dir="rtl"' : 'dir="ltr"');
      expect(html).toContain(
        lang === "ar"
          ? "فحص الاتصال ومتابعة المحادثة"
          : "Check connection and continue in chat"
      );
      expect(html).not.toContain("Read my personal workflows");
      expect(m.links[0].href).toBe("/chat/pending-123?connected=n8n");
      expect(takePendingTask("pending-123", "n8n")).toBeNull();
      m.links[0].onClick?.({} as MouseEvent<HTMLAnchorElement>);
      expect(takePendingTask("pending-123", "n8n")?.text).toBe(
        "Read my personal workflows"
      );
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    "https://other.example/chat/a",
    "//other.example",
    "/admin",
    "/chat/../admin",
  ])("refuses the unsafe return destination %s", (returnTo) => {
    expect(safeReturnPath(returnTo)).toBeNull();
    const html = renderToStaticMarkup(
      createElement(ConnectorReturnToChat, {
        returnTo,
        providerId: "n8n",
        lang: "en",
      })
    );
    expect(html).toBe("");
    expect(connectorSettingsHref("n8n", returnTo)).toBe(
      "/settings/integrations?advanced=n8n#connector-settings"
    );
  });

  it("fails closed for non-string destinations and preserves the known provider settings anchor", () => {
    expect(safeReturnPath(["/chat/a"])).toBeNull();
    expect(connectorSettingsHref("n8n", "/chat/a")).toBe(
      "/settings/integrations?advanced=n8n&returnTo=%2Fchat%2Fa#connector-settings"
    );
  });
});

describe("OAuth return cookie lifecycle", () => {
  const base = "https://preview.example";
  const bounce = () => NextResponse.redirect(`${base}/settings/integrations`);

  it("retains a valid return path only for the new authorization flow", () => {
    const response = rememberReturnTo(
      bounce(),
      new Request(
        `${base}/api/integrations/github/connect?returnTo=%2Fchat%2Fpending-123`
      )
    );
    expect(response.cookies.get(RETURN_TO_COOKIE)?.value).toBe(
      "/chat/pending-123"
    );
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=600");
  });

  it.each(["", "?returnTo=https%3A%2F%2Fother.example"])(
    "clears a previous pending chat when the next flow has no valid return path (%s)",
    (query) => {
      const response = rememberReturnTo(
        bounce(),
        new Request(`${base}/api/integrations/github/connect${query}`, {
          headers: { cookie: `${RETURN_TO_COOKIE}=%2Fchat%2Fold` },
        })
      );
      expect(response.cookies.get(RETURN_TO_COOKIE)?.value).toBe("");
      expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    }
  );

  it.each([true, false])(
    "returns only to the originating local chat and consumes the return cookie (success=%s)",
    (success) => {
      const response = applyReturnTo(
        bounce(),
        new Request(`${base}/api/integrations/github/callback`, {
          headers: { cookie: `${RETURN_TO_COOKIE}=%2Fchat%2Fpending-123` },
        }),
        "github",
        success
      );
      expect(response.headers.get("location")).toBe(
        `${base}/chat/pending-123?${success ? "connected" : "connect_error"}=github`
      );
      expect(response.cookies.get(RETURN_TO_COOKIE)?.value).toBe("");
    }
  );

  it("ignores a malformed encoded return cookie instead of failing an otherwise valid callback", () => {
    const response = applyReturnTo(
      bounce(),
      new Request(`${base}/api/integrations/github/callback`, {
        headers: { cookie: `${RETURN_TO_COOKIE}=%E0%A4%A` },
      }),
      "github",
      true
    );
    expect(response.headers.get("location")).toBe(
      `${base}/settings/integrations`
    );
  });
});
