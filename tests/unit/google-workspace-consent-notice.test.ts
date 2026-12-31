import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GoogleDriveConnectionControl } from "@/components/google-drive-connection-control";
import {
  GoogleWorkspaceConsentNotice,
  googleWorkspaceAccess,
} from "@/components/google-workspace-consent-notice";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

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
            ? "موافقة العضو في محادثته"
            : "approval in their own chat"
        );
        expect(html).toContain('href="/privacy"');
      }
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
    expect(choice).toContain(
      "عرض أحداث تقاويم Google وإنشائها وتعديلها وحذفها"
    );
  });

  it.each(["ar", "en"] as const)(
    "separates the full Google grant from ZOOKA's supported operations (%s)",
    (lang) => {
      for (const access of ["full", "choice"] as const) {
        const html = renderToStaticMarkup(
          createElement(GoogleWorkspaceConsentNotice, {
            ar: lang === "ar",
            access,
          })
        );
        expect(html).toContain(
          lang === "ar"
            ? "قراءة رسائل Gmail وملفات Drive"
            : "read Gmail messages and Drive files"
        );
        expect(html).toContain(
          lang === "ar" ? "إرسال رسائل Gmail" : "send Gmail messages"
        );
        expect(html).toContain(
          lang === "ar"
            ? "عرض أحداث تقاويم Google وإنشائها وتعديلها وحذفها"
            : "view, create, edit, and delete Google Calendar events"
        );
        expect(html).toContain(
          lang === "ar"
            ? "أدوات التقويم الحالية في زوكا"
            : "ZOOKA’s current Calendar tools"
        );
        expect(html).toContain(
          lang === "ar" ? "تقويمك الأساسي" : "primary calendar"
        );
        expect(html).toContain(
          lang === "ar" ? "المحادثة للقراءة فقط" : "Chat remains read-only"
        );
        expect(html).toContain(lang === "ar" ? "خطة مدفوعة" : "paid plan");
        expect(html).toContain(
          lang === "ar"
            ? "موافقتك على كل إجراء"
            : "your approval for each action"
        );
      }
    }
  );
});
