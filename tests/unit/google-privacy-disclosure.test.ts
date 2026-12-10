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
      personalAccess: "لا يمنح أعضاء آخرين استخدام حسابه",
      actionApproval: "في محادثتك على كل إجراء",
      paidAgent: "وضع الوكيل على خطة مدفوعة",
      personalRevocation: "يمكنك فصل ربط حسابك الشخصي",
      mailboxCounts: "عدد الرسائل وسلاسلها",
      providerRevocation: "ويحاول إبطال التفويض",
      chatHistory: "في سجل المحادثة بعد فصل الاتصال",
      calendarGrant: "بعرض الأحداث وإنشائها وتعديلها وحذفها في تقاويمك",
      calendarTools: "أدوات التقويم الحالية في زوكا",
      toolResults: "المحادثة أو الوكيل",
      combinedRead: "ربط عدة خدمات للقراءة فقط",
      combinedFull: "الربط الكامل لعدة خدمات",
      individual: "عند اختيار خدمة واحدة",
      replacement: "تستبدل الموافقة الجديدة",
      noAutoCombine: "لا تجمع الصلاحيات تلقائيًا",
    },
    {
      lang: "en",
      dir: "ltr",
      limitedUse: "Limited Use requirements",
      personalAccess: "does not grant other members use of that account",
      actionApproval: "your approval for each action in your own chat",
      paidAgent: "Agent mode on a paid plan",
      personalRevocation: "You can disconnect your personal",
      mailboxCounts: "mailbox message and thread counts",
      providerRevocation: "attempts to revoke the grant",
      chatHistory: "in your chat history after disconnection",
      calendarGrant: "viewing, creating, editing, and deleting events across your calendars",
      calendarTools: "ZOOKA’s current Calendar tools",
      toolResults: "Chat or Agent uses",
      combinedRead: "combined read-only connection",
      combinedFull: "combined full connection",
      individual: "When you select one service",
      replacement: "New consent replaces the permissions saved",
      noAutoCombine: "permissions are not combined automatically",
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
    expect(html).toContain(copy.personalAccess);
    expect(html).toContain(copy.actionApproval);
    expect(html).toContain(copy.paidAgent);
    expect(html).toContain(copy.personalRevocation);
    expect(html).not.toMatch(
      /Eligible workspace members|shared connection|Workspace admins can disconnect|الاتصال المشترك|الربط المشترك/
    );
    expect(html).toContain(copy.mailboxCounts);
    expect(html).toContain(
      'href="https://developers.google.com/terms/api-services-user-data-policy"'
    );
    expect(html).toContain(copy.providerRevocation);
    expect(html).toContain(copy.chatHistory);
    expect(html).toContain(copy.calendarGrant);
    expect(html).toContain(copy.calendarTools);
    expect(html).toContain(copy.toolResults);
    expect(html).toContain(copy.combinedRead);
    expect(html).toContain(copy.combinedFull);
    expect(html).toContain(copy.individual);
    expect(html).toContain(copy.replacement);
    expect(html).toContain(copy.noAutoCombine);
    expect(html).toContain('href="https://myaccount.google.com/connections"');
  });
});
