import { createElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GoogleConnectionLink,
  GoogleDriveConnectionControl,
} from "@/components/google-drive-connection-control";
import {
  GoogleWorkspaceConsentNotice,
  googleWorkspaceAccess,
} from "@/components/google-workspace-consent-notice";
import {
  rememberLastUserMessage,
  takePendingTask,
} from "@/lib/agent/pending-task";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Google Workspace pre-consent disclosure", () => {
  it.each(["ar", "en"] as const)(
    "discloses data sharing and approval in %s before connecting and reconnecting",
    (lang) => {
      for (const connected of [true, false]) {
        const html = renderToStaticMarkup(
          createElement(GoogleDriveConnectionControl, {
            configured: true,
            connected,
            canManage: true,
            lang,
          })
        );
        const notice = html.indexOf(
          'data-testid="google-workspace-disclosure"'
        );
        const handoff = html.indexOf(
          'href="/api/integrations/google-drive/connect"'
        );
        expect(notice).toBeGreaterThanOrEqual(0);
        expect(handoff).toBeGreaterThan(notice);
        expect(
          html.indexOf(
            'href="/api/integrations/google-drive/connect?access=read"'
          )
        ).toBeGreaterThan(notice);
        expect(html).toContain(
          lang === "ar" ? "مزوّد نموذج الذكاء الاصطناعي" : "AI model provider"
        );
        expect(html).toContain(
          lang === "ar"
            ? "موافقتك على كل إجراء"
            : "your approval for each action"
        );
        expect(html).toContain(
          lang === "ar"
            ? "لا يمنح هذا الربط أعضاء آخرين"
            : "does not grant other members access"
        );
        expect(html).toContain(lang === "ar" ? "خطة مدفوعة" : "paid plan");
        expect(html).toContain(
          lang === "ar" ? "المحادثة للقراءة فقط" : "Chat remains read-only"
        );
        expect(html).not.toMatch(
          /Eligible workspace members|shared connection|موافقة العضو/
        );
        expect(html).toContain('href="/privacy"');
      }
    }
  );

  it.each(["gmail", "google_drive", "google_calendar"] as const)(
    "keeps the local Chat and the exact %s product only after the user clicks",
    (providerId) => {
      rememberLastUserMessage(
        "pending-123",
        "Read my requested Google product"
      );
      const link = GoogleConnectionLink({
        providerId,
        returnTo: "/chat/pending-123",
        access: "full",
        children: "Connect",
      });
      expect(link.props.href).toBe(
        "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fpending-123"
      );
      expect(takePendingTask("pending-123", "google_drive")).toBeNull();
      link.props.onClick({
        defaultPrevented: false,
      } as MouseEvent<HTMLAnchorElement>);
      expect(takePendingTask("pending-123", "google_drive")).toMatchObject({
        requestedProvider: providerId,
        text: "Read my requested Google product",
      });
    }
  );

  it("keeps the read-only choice and its safe Chat return without offering it for Calendar", () => {
    const read = GoogleConnectionLink({
      providerId: "gmail",
      returnTo: "/chat/pending-123",
      access: "read",
    });
    expect(read.props.href).toBe(
      "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fpending-123&access=read"
    );
    const calendar = renderToStaticMarkup(
      createElement(GoogleDriveConnectionControl, {
        configured: true,
        connected: false,
        canManage: true,
        lang: "en",
        requestedProvider: "google_calendar",
        returnTo: "/chat/pending-123",
      })
    );
    expect(calendar).toContain("view, create, edit, and delete Google Calendar events");
    expect(calendar).toContain("read Gmail messages and Drive files");
    expect(calendar).toContain("returnTo=%2Fchat%2Fpending-123");
    expect(calendar).not.toContain("access=read");
    expect(calendar).not.toContain("Choose Read only");
  });

  it.each(["gmail", "google_drive"] as const)(
    "defaults a new %s connection to reading and requires a separate full-access choice",
    (providerId) => {
      const link = GoogleConnectionLink({ providerId });
      expect(link.props.href).toBe(
        "/api/integrations/google-drive/connect?access=read"
      );
      const html = renderToStaticMarkup(
        createElement(GoogleDriveConnectionControl, {
          configured: true,
          connected: false,
          canManage: true,
          lang: "en",
          requestedProvider: providerId,
        })
      );
      const primary = html.match(/<a\b[^>]*data-testid="google-drive-connect"[^>]*>/)?.[0];
      expect(primary).toContain('href="/api/integrations/google-drive/connect?access=read"');
      expect(html).toContain("Connect with the full permissions shown");
      expect(html).toContain('href="/api/integrations/google-drive/connect"');
    }
  );

  it("does not save a request for a cancelled click or accept an external return destination", () => {
    rememberLastUserMessage("pending-123", "my task");
    const cancelled = GoogleConnectionLink({ returnTo: "/chat/pending-123" });
    cancelled.props.onClick({
      defaultPrevented: true,
    } as MouseEvent<HTMLAnchorElement>);
    expect(takePendingTask("pending-123", "google_drive")).toBeNull();
    const external = GoogleConnectionLink({
      returnTo: "https://other.example/chat/pending-123",
      access: "read",
    });
    expect(external.props.href).toBe(
      "/api/integrations/google-drive/connect?access=read"
    );
    external.props.onClick({
      defaultPrevented: false,
    } as MouseEvent<HTMLAnchorElement>);
    expect(takePendingTask("pending-123", "google_drive")).toBeNull();
  });

  it.each([
    { configured: false, canManage: true },
    { configured: true, canManage: false },
  ])(
    "keeps unavailable or unauthorized connection actions blocked (%j)",
    (state) => {
      const html = renderToStaticMarkup(
        createElement(GoogleDriveConnectionControl, {
          ...state,
          connected: false,
          lang: "en",
        })
      );
      expect(html).not.toContain(
        'href="/api/integrations/google-drive/connect'
      );
    }
  );

  it("describes only the scopes selected by the handoff", () => {
    const path = "/api/integrations/google-drive/connect";
    expect(googleWorkspaceAccess(path)).toBe("full");
    expect(
      googleWorkspaceAccess(`${path}?returnTo=%2Fchat%2Fid&access=read`)
    ).toBe("read");
    expect(
      googleWorkspaceAccess("/api/integrations/google-growth/connect")
    ).toBeNull();
    expect(
      googleWorkspaceAccess("/api/integrations/github/connect")
    ).toBeNull();
    const read = renderToStaticMarkup(
      createElement(GoogleWorkspaceConsentNotice, { ar: false, access: "read" })
    );
    expect(read).toContain("read-only");
    expect(read).not.toMatch(/calendar|approv/i);
    const choice = renderToStaticMarkup(
      createElement(GoogleWorkspaceConsentNotice, {
        ar: true,
        access: "choice",
      })
    );
    expect(choice).toContain("اختر «قراءة فقط»");
    expect(choice).toContain("عرض أحداث تقاويم Google وإنشائها وتعديلها وحذفها");
  });

  it.each(["ar", "en"] as const)(
    "separates the full Google grant from ZOOKA's supported operations (%s)",
    (lang) => {
      for (const access of ["full", "choice"] as const) {
        const html = renderToStaticMarkup(createElement(GoogleWorkspaceConsentNotice, { ar: lang === "ar", access }));
        expect(html).toContain(lang === "ar" ? "قراءة رسائل Gmail وملفات Drive" : "read Gmail messages and Drive files");
        expect(html).toContain(lang === "ar" ? "إرسال رسائل Gmail" : "send Gmail messages");
        expect(html).toContain(lang === "ar" ? "عرض أحداث تقاويم Google وإنشائها وتعديلها وحذفها" : "view, create, edit, and delete Google Calendar events");
        expect(html).toContain(lang === "ar" ? "أدوات التقويم الحالية في زوكا" : "ZOOKA’s current Calendar tools");
        expect(html).toContain(lang === "ar" ? "تقويمك الأساسي" : "primary calendar");
        expect(html).toContain(lang === "ar" ? "المحادثة للقراءة فقط" : "Chat remains read-only");
        expect(html).toContain(lang === "ar" ? "خطة مدفوعة" : "paid plan");
        expect(html).toContain(lang === "ar" ? "موافقتك على كل إجراء" : "your approval for each action");
      }
    }
  );
});
