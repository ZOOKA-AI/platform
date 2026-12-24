import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { createElement } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import { GOOGLE_READ_SCOPES } from "@/lib/integrations/google-drive/token-response";
import { GOOGLE_GROWTH_SCOPES } from "@/lib/integrations/google-growth/scopes";

const { cookies } = vi.hoisted(() => ({ cookies: vi.fn() }));

vi.mock("next/headers", () => ({ cookies }));
vi.mock("@/components/marketing/site-header", () => ({
  SiteHeader: () => null,
}));

function renderPolicy() {
  const html = new PassThrough();
  const stream = renderToPipeableStream(createElement(PrivacyPage), {
    onAllReady: () => stream.pipe(html),
    onShellError: (error) => html.destroy(error as Error),
  });
  return text(html);
}

describe("Google OAuth privacy disclosures", () => {
  it.each([
    {
      lang: "ar",
      dir: "rtl",
      limitedUse: "متطلبات الاستخدام المحدود",
      sharedAccess: "أعضاء مساحة العمل المصرّح لهم",
      actionApproval: "في محادثته على الإجراء",
      mailboxCounts: "عدد الرسائل وسلاسلها",
      providerRevocation: "ويحاول إبطال التفويض",
      chatHistory: "في سجل المحادثة بعد فصل الاتصال",
    },
    {
      lang: "en",
      dir: "ltr",
      limitedUse: "Limited Use requirements",
      sharedAccess: "Eligible workspace members",
      actionApproval: "in their own chat",
      mailboxCounts: "mailbox message and thread counts",
      providerRevocation: "attempts to revoke the grant",
      chatHistory: "in your chat history after disconnection",
    },
  ])("renders real scopes and disconnection details in $lang", async (copy) => {
    cookies.mockResolvedValue({ get: () => ({ value: copy.lang }) });

    const html = await renderPolicy();

    expect(html).toContain(`dir="${copy.dir}" lang="${copy.lang}"`);
    for (const scope of [...GOOGLE_READ_SCOPES, ...GOOGLE_GROWTH_SCOPES]) {
      expect(html).toContain(
        `(${scope.replace("https://www.googleapis.com/auth/", "")})`
      );
    }
    expect(html).toContain(copy.limitedUse);
    expect(html).toContain(copy.sharedAccess);
    expect(html).toContain(copy.actionApproval);
    expect(html).toContain(copy.mailboxCounts);
    expect(html).toContain(
      'href="https://developers.google.com/terms/api-services-user-data-policy"'
    );
    expect(html).toContain(copy.providerRevocation);
    expect(html).toContain(copy.chatHistory);
    expect(html).toContain('href="https://myaccount.google.com/connections"');
  });
});
