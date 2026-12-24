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
    expect(choice).toContain("قراءة أحداث التقويم");
  });
});
