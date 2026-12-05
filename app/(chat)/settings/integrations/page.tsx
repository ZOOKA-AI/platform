import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, Settings2 } from "lucide-react";
import { redirect } from "next/navigation";
import { ConnectorLogo } from "@/components/connector-logo";
import { ConnectorProbeButton } from "@/components/connector-probe-button";
import { GoogleDriveConnectionControl } from "@/components/google-drive-connection-control";
import { N8nConnectionControl } from "@/components/n8n-connection-control";
import { OAuthConnectionControl } from "@/components/oauth-connection-control";
import { TokenConnectionControl } from "@/components/token-connection-control";
import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { getGoogleDriveCallbackFeedback } from "@/lib/integrations/google-drive/callback-feedback";
import { isGoogleDriveConfigured } from "@/lib/integrations/google-drive/server";
import { getConnectorDetails } from "@/lib/integrations/connectors/detail";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { INTEGRATION_PLAYBOOKS } from "@/lib/integrations/playbooks";
import { CONNECTOR_SPECS } from "@/lib/integrations/connectors/registry";
import { isOAuthProviderConfigured } from "@/lib/integrations/oauth/config";
import {
  getIntegrationProviders,
  isWhatsAppConfigured,
  type IntegrationProvider,
  PROVIDER_CATEGORIES,
} from "@/lib/integrations/providers";
import { listWorkspaceIntegrations } from "@/lib/integrations/catalog";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { withTenantPage } from "@/lib/db/request-tenant";

export const metadata: Metadata = {
  title: "Integrations",
};

async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{
    googleDrive?: string;
    github?: string;
    vercel?: string;
    x?: string;
    shopify?: string;
    slack?: string;
    notion?: string;
    advanced?: string;
  }>;
}) {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const lang = await getLang();
  const isArabic = lang === "ar";
  const entitlements = await getWorkspaceEntitlements(context.organizationId);
  // Stored account and declared reads per connector, read once for the whole page.
  const connectorDetails = await getConnectorDetails(context.organizationId).catch(
    () => new Map<string, never>()
  );
  const { googleDrive, github, vercel, x, shopify, slack, notion, advanced } =
    await searchParams;
  // The full settings and step-by-step guides stay available, folded under the directory.
  const advancedOpen = Boolean(
    advanced || googleDrive || github || vercel || x || shopify || slack || notion
  );
  const oauthFeedback = (() => {
    const entries: [string, string | undefined][] = [
      ["GitHub", github],
      ["Vercel", vercel],
      ["X", x],
      ["Shopify", shopify],
      ["Slack", slack],
      ["Notion", notion],
    ];
    const active = entries.find(([, value]) => value);
    if (!active) {
      return null;
    }
    const [label, outcome] = active;
    const messages: Record<string, { ar: string; en: string }> = {
      success: {
        ar: `تم ربط ${label} بهذه المساحة. الرموز محفوظة مشفّرة.`,
        en: `${label} is connected to this workspace. Tokens are stored encrypted.`,
      },
      upgrade: {
        ar: `ربط ${label} متاح في الباقات المدفوعة.`,
        en: `Connecting ${label} requires a paid plan.`,
      },
      unavailable: {
        ar: `إعدادات ${label} غير مكتملة على السيرفر.`,
        en: `${label} is not configured on the server.`,
      },
      token_failed: {
        ar: `رفض ${label} تبادل الرمز. أعد المحاولة.`,
        en: `${label} rejected the token exchange. Try again.`,
      },
      storage_failed: {
        ar: `تعذّر حفظ رموز ${label} بأمان.`,
        en: `Could not store the ${label} tokens securely.`,
      },
      shop_required: {
        ar: `اكتب اسم متجرك (مثل mystore.myshopify.com) ثم اضغط ربط.`,
        en: `Type your store name (like mystore.myshopify.com), then press Connect.`,
      },
      error: {
        ar: `لم يكتمل ربط ${label}.`,
        en: `Connecting ${label} did not complete.`,
      },
    };
    const message = messages[outcome ?? "error"] ?? messages.error;
    return {
      isError: outcome !== "success",
      text: isArabic ? message.ar : message.en,
    };
  })();
  const feedback = getGoogleDriveCallbackFeedback(googleDrive, lang);
  const googleDriveConfigured = isGoogleDriveConfigured();
  const xConfigured = isOAuthProviderConfigured("x");
  // One source of truth shared with /api/integrations/status: a badge reads
  // "connected" only when the stored credential works right now.
  // Neither of the two status reads may take the page down. A settings screen
  // that 500s because one provider probe misbehaved is worse than a card that
  // honestly shows no measured status.
  const liveStatus = await getLiveIntegrationStatus(context.organizationId, {
    googleConfigured: googleDriveConfigured,
  }).catch(() => ({
    connected: new Set<string>(),
    needsReconnect: new Set<string>(),
  }));
  const connectedIds = liveStatus.connected;
  const needsReconnectIds = liveStatus.needsReconnect;
  const googleDriveConnected = connectedIds.has("google_drive");
  const googleNeedsReconnect = ["google_drive", "gmail", "google_calendar"].some(
    (id) => needsReconnectIds.has(id)
  );
  const providers: IntegrationProvider[] = getIntegrationProviders(
    isWhatsAppConfigured(process.env)
  );
  // Credentials stored by the workspace (Stripe, Supabase, GitHub, Vercel, n8n)
  // live in integration_connection; surface them so a provider only reads
  // "connected" when a real encrypted credential exists for this workspace.
  try {
    for (const stored of await listWorkspaceIntegrations(
      context.organizationId
    )) {
      if (stored.status === "connected") {
        connectedIds.add(stored.providerId);
      }
    }
  } catch {
    // the table may be unreachable in a degraded deploy; badges fall back to
    // the Google Drive state only.
  }
  const grouped = providers.reduce<Record<string, IntegrationProvider[]>>(
    (accumulator, provider) => {
      accumulator[provider.category] = [
        ...(accumulator[provider.category] ?? []),
        provider,
      ];
      return accumulator;
    },
    {}
  );

  const canManage =
    context.user.type === "regular" &&
    ["owner", "admin"].includes(context.role);

  return (
    <main
      className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">
          {isArabic ? "الموصلات" : "Connectors"}
        </h1>
        <p className="text-muted-foreground text-sm">
          {isArabic
            ? "اربط أدواتك بضغطة: اختر الخدمة، وافق على صفحتها الرسمية، وارجع متصلاً. الحالة تُقاس بفحص حي، ولا يظهر «متصل» قبل أن يعمل الاتصال فعلاً."
            : "Connect your tools in one click: pick the service, approve on its own page, and come back connected. Status comes from a live check; nothing shows as connected until it works."}
        </p>
      </header>

      {feedback && (
        <p
          aria-live="polite"
          className="rounded-md border px-4 py-3 text-sm"
          data-testid="google-drive-callback-feedback"
          role={
            googleDrive === "error" || googleDrive === "unavailable" || googleDrive === "retry"
              ? "alert"
              : "status"
          }
        >
          {feedback}
        </p>
      )}

      {oauthFeedback && (
        <p
          aria-live="polite"
          className="rounded-md border px-4 py-3 text-sm"
          data-testid="oauth-callback-feedback"
          role={oauthFeedback.isError ? "alert" : "status"}
        >
          {oauthFeedback.text}
        </p>
      )}

      <section
        aria-label={isArabic ? "مركز الاتصال الذكي" : "Smart Connect"}
        className="flex flex-col gap-3 rounded-xl border p-3 sm:p-4"
        data-testid="smart-connect-section"
      >
        <div className="flex flex-col gap-1">
          <h2 className="sr-only">{isArabic ? "مركز الاتصال الذكي" : "Smart Connect"}</h2>
        </div>
        <SmartConnectCenter lang={lang} />
      </section>

      <details className="group rounded-xl border" open={advancedOpen}>
        <summary className="cursor-pointer select-none px-4 py-3 font-medium text-sm">
          {isArabic
            ? "إعدادات متقدمة وأدلة الربط خطوة بخطوة"
            : "Advanced settings and step-by-step guides"}
        </summary>
        <div className="flex flex-col gap-6 p-3 sm:p-4">
      <section
        aria-label={isArabic ? "حالة التكاملات" : "Integration status"}
        className="grid gap-4"
      >
        <article className="flex items-center justify-between gap-4 rounded-lg border p-5">
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">Google Drive &amp; Gmail</h2>
            <p className="text-muted-foreground text-sm">
              {isArabic
                ? "البحث عن ملفات Google Docs والنصوص وقراءتها. لا يمكن للوكيل تعديل الملفات."
                : "Search and read Google Docs and text files. The Agent cannot modify files."}
            </p>
            <p className="text-muted-foreground text-xs">
              {isArabic
                ? "تُحفظ الرموز مشفّرة ومقيّدة بمساحة العمل. يُرسل نص الملف المقروء إلى النموذج ويُحفظ ضمن المحادثة."
                : "Tokens are encrypted and scoped to this workspace. Read file text is sent to the model and saved with the chat."}
            </p>
            {googleNeedsReconnect ? (
              <p
                className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-amber-800 text-sm dark:text-amber-300"
                role="status"
              >
                {isArabic
                  ? "صلاحيات Google المحفوظة لم تعد تعمل، لذلك لا يستطيع الوكيل قراءة Gmail أو Drive أو التقويم. اضغط «تحديث صلاحيات Gmail والتقويم» ووافق على كل الصلاحيات."
                  : "The saved Google permission no longer works, so the Agent cannot read Gmail, Drive or Calendar. Use “Update Gmail and Calendar permissions” and approve every permission."}
              </p>
            ) : null}
          </div>
          {entitlements.canConnectIntegrations ? (
            <GoogleDriveConnectionControl
              canManage={canManage}
              configured={googleDriveConfigured}
              connected={googleDriveConnected}
              lang={lang}
            />
          ) : (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed p-4">
              <p className="text-sm font-medium">
                {isArabic
                  ? "ربط التكاملات متاح في الباقات المدفوعة"
                  : "Connecting integrations requires a paid plan"}
              </p>
              <p className="text-muted-foreground text-xs">
                {isArabic
                  ? "الباقة المجانية تشمل المحادثة فقط. الباقة الاحترافية تضيف ربط حسابك وتشغيل الوكيل."
                  : "The free plan covers chat only. Pro adds account connections and agent runs."}
              </p>
              <Link
                className="bg-foreground text-background rounded-md px-3 py-1.5 text-xs font-medium"
                href="/pricing"
              >
                {isArabic ? "رقّي الباقة" : "Upgrade plan"}
              </Link>
            </div>
          )}
        </article>
        <article className="flex flex-col gap-3 rounded-lg border p-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">
              {isArabic ? "سيرفر n8n الخاص بك" : "Your own n8n server"}
            </h2>
            <p className="text-muted-foreground text-sm">
              {isArabic
                ? "اربط سيرفر n8n بتاعك برابطه ومفتاح الـAPI، والوكيل يشغّل الـworkflows على البنية التحتية بتاعتك أنت. مفيش أي سيرفر مشترك."
                : "Connect your own n8n instance with its URL and API key. The agent triggers workflows on your own infrastructure; no shared server is involved."}
            </p>
          </div>
          {entitlements.canConnectIntegrations ? (
            <N8nConnectionControl lang={lang} />
          ) : (
            <p className="text-muted-foreground text-xs">
              {isArabic
                ? "متاح في الباقات المدفوعة."
                : "Available on paid plans."}
            </p>
          )}
        </article>
        <section className="flex flex-col gap-3 rounded-lg border p-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">
              {isArabic
                ? "دليل الربط من الصفر لكل منصة"
                : "Connect any provider from zero"}
            </h2>
            <p className="text-muted-foreground text-sm">
              {isArabic
                ? "كل منصة هنا فيها خطوات إنشاء الحساب واستخراج الاعتماد وموضع لصقه وفحص التأكيد. الوكيل يستخدم نفس الدليل ليجيب أي مستخدم، ولا يطلب أي سر داخل المحادثة."
                : "Each provider lists how to create the account, where the credential comes from, where to paste it and how it is verified. The agent answers tenants from this same guide and never asks for a secret in chat."}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            {INTEGRATION_PLAYBOOKS.map((playbook) => {
              const provider = providers.find(
                (entry) => entry.id === playbook.providerId
              );
              if (!provider) {
                return null;
              }
              return (
                <details
                  className="rounded-md border px-3 py-2"
                  key={playbook.providerId}
                >
                  <summary className="cursor-pointer text-sm font-medium">
                    {isArabic ? provider.nameAr : provider.name}
                    {playbook.selfServe ? null : (
                      <span className="text-muted-foreground">
                        {isArabic ? " · يحتاج خطوة منصة" : " · platform step needed"}
                      </span>
                    )}
                  </summary>
                  <div className="mt-2 flex flex-col gap-2 text-sm">
                    <p className="text-muted-foreground">
                      {isArabic ? "الاعتماد: " : "Credential: "}
                      {isArabic ? playbook.credentialAr : playbook.credentialEn}
                    </p>
                    {playbook.prerequisites.length ? (
                      <div>
                        <p className="font-medium">
                          {isArabic ? "قبل البدء" : "Prerequisites"}
                        </p>
                        <ul className="text-muted-foreground list-disc ps-5">
                          {playbook.prerequisites.map((item) => (
                            <li key={item.en}>{isArabic ? item.ar : item.en}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <div>
                      <p className="font-medium">
                        {isArabic ? "الخطوات" : "Steps"}
                      </p>
                      <ol className="text-muted-foreground list-decimal ps-5">
                        {playbook.steps.map((step) => (
                          <li key={step.en}>{isArabic ? step.ar : step.en}</li>
                        ))}
                      </ol>
                    </div>
                    <p className="text-muted-foreground">
                      {isArabic ? "التحقق: " : "Verification: "}
                      {isArabic ? playbook.verifyAr : playbook.verifyEn}
                    </p>
                    {playbook.limitsAr || playbook.limitsEn ? (
                      <p className="text-muted-foreground">
                        {isArabic ? "حدود معروفة: " : "Known limits: "}
                        {isArabic ? playbook.limitsAr : playbook.limitsEn}
                      </p>
                    ) : null}
                  </div>
                </details>
              );
            })}
          </div>
        </section>
        <article className="flex flex-col gap-3 rounded-lg border p-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">
              {isArabic ? "GitHub و Vercel" : "GitHub & Vercel"}
            </h2>
            <p className="text-muted-foreground text-sm">
              {isArabic
                ? "اربط GitHub وVercel مرة واحدة؛ يرتبط الحساب بضغطة عبر OAuth أو بتوكن وصول شخصي (BYOK). يحفظ النظام التوكن مشفّرًا بـAES-256-GCM ولا تُحفظ أي كلمة مرور، ويمكن فصل الحساب في أي وقت فيُحذف التوكن."
                : "Connect GitHub and Vercel once, either with one-click OAuth or a personal access token (BYOK). Tokens are stored with AES-256-GCM encryption, no password is ever saved, and disconnecting deletes the token."}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <OAuthConnectionControl
              canManage={canManage}
              label="GitHub"
              lang={lang}
              provider="github"
              tokenHint="ghp_… / github_pat_…"
            />
            <OAuthConnectionControl
              canManage={canManage}
              label="Vercel"
              lang={lang}
              provider="vercel"
              tokenHint="Vercel access token"
            />
          </div>
        </article>
        {/* Meta and LinkedIn are real OAuth servers, so they get the same one-click path as GitHub
            and Vercel instead of asking the owner to copy a token out of a developer console.
            Instagram is not a separate grant: it is reachable through the pages the Meta consent
            returns, so one button covers both cards below. */}
        <article className="flex flex-col gap-3 rounded-lg border p-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">
              {isArabic ? "ميتا وإنستغرام ولينكدإن" : "Meta, Instagram & LinkedIn"}
            </h2>
            <p className="text-muted-foreground text-sm">
              {isArabic
                ? "ربط بضغطة عبر OAuth. موافقة ميتا الواحدة تمنح الصفحات التي تديرها وحساب إنستغرام التجاري المرتبط بها، فلذلك يكفي زر واحد للاثنين. يبقى لصق التوكن متاحًا أسفل الصفحة لمن يفضّل توكنًا يدويًا."
                : "One-click OAuth. A single Meta consent covers the pages you manage and the Instagram business account linked to them, so one button serves both cards below. Pasting a token stays available further down for anyone who prefers it."}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <OAuthConnectionControl
              canManage={canManage}
              label={isArabic ? "ميتا وإنستغرام" : "Meta & Instagram"}
              lang={lang}
              provider="meta"
              tokenHint="EAAG…"
            />
            <OAuthConnectionControl
              canManage={canManage}
              label="LinkedIn"
              lang={lang}
              provider="linkedin"
              tokenHint="AQV…"
            />
          </div>
        </article>
        {Object.entries(grouped).map(([category, items]) => (
          <div className="flex flex-col gap-3" key={category}>
            <h3 className="text-muted-foreground text-sm font-medium">
              {isArabic
                ? (PROVIDER_CATEGORIES[category]?.ar ?? category)
                : (PROVIDER_CATEGORIES[category]?.en ?? category)}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {items.map((provider) => {
                const configured = provider.id !== "x" || xConfigured;
                const connected =
                  connectedIds.has(provider.id) && configured;
                const needsReconnect =
                  needsReconnectIds.has(provider.id) && configured;
                const available = provider.status === "available";
                return (
                  <article
                    className="flex scroll-mt-24 flex-col gap-2 rounded-lg border p-4"
                    data-provider={provider.id}
                    id={provider.id}
                    key={provider.id}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ConnectorLogo providerId={provider.id} />
                        <h4 className="text-sm font-medium">
                          {isArabic ? provider.nameAr : provider.name}
                        </h4>
                      </div>
                      <span
                        className={
                          connected
                            ? "shrink-0 rounded-full border border-emerald-600/40 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-400"
                            : needsReconnect
                              ? "shrink-0 rounded-full border border-amber-500/50 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-400"
                              : "text-muted-foreground shrink-0 rounded-full border px-2 py-0.5 text-[11px]"
                        }
                      >
                        {connected
                          ? isArabic
                            ? "متصل"
                            : "Connected"
                          : needsReconnect
                            ? isArabic
                              ? "يحتاج إعادة ربط"
                              : "Reconnect needed"
                            : available && configured
                              ? provider.id === "whatsapp"
                                ? isArabic
                                  ? "مهيأ على الخادم"
                                  : "Server configured"
                                : isArabic
                                  ? "ربط ذاتي"
                                  : "Self-serve"
                            : provider.id === "x"
                              ? isArabic
                                ? "غير مُعدّ"
                                : "Not configured"
                              : provider.status === "beta"
                                ? isArabic
                                  ? "عبر الوكيل"
                                  : "Via agent"
                                : isArabic
                                  ? "قريبًا"
                                  : "Coming soon"}
                      </span>
                    </div>
                    <p className="text-muted-foreground text-xs">
                      {isArabic ? provider.descriptionAr : provider.description}
                    </p>
                    {(() => {
                      const detail = connectorDetails.get(provider.id);
                      const playbook = INTEGRATION_PLAYBOOKS.find(
                        (entry) => entry.providerId === provider.id
                      );
                      const attention = needsReconnect || Boolean(detail?.lastError);
                      if (!detail && !playbook && !available) {
                        return null;
                      }
                      return (
                        <details
                          className="group mt-1 rounded-md border bg-muted/20 [&_summary::-webkit-details-marker]:hidden"
                          data-settings={provider.id}
                          open={attention}
                        >
                          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-xs font-medium">
                            <span className="flex items-center gap-1.5">
                              <Settings2 aria-hidden="true" className="size-4" />
                              {isArabic ? "الإعدادات" : "Settings"}
                            </span>
                            <span className="text-muted-foreground text-[11px] font-normal">
                              {detail?.account ??
                                (connected
                                  ? isArabic
                                    ? "متصل"
                                    : "Connected"
                                  : isArabic
                                    ? "غير مربوط"
                                    : "Not connected")}
                            </span>
                          </summary>
                          <div className="flex flex-col gap-3 border-t p-3">
                            {playbook ? (
                              <div className="flex flex-col gap-1.5 text-[11px]">
                                <p className="font-medium text-xs">
                                  {playbook.connection === "oauth"
                                    ? isArabic
                                      ? "طريقة الربط: موافقة بضغطة (OAuth)"
                                      : "How to connect: one-click consent (OAuth)"
                                    : isArabic
                                      ? "طريقة الحصول على التوكن"
                                      : "How to get the token"}
                                </p>
                                <p className="text-muted-foreground">
                                  {isArabic ? playbook.credentialAr : playbook.credentialEn}
                                </p>
                                <ol className="text-muted-foreground list-decimal ps-4">
                                  {playbook.steps.map((step) => (
                                    <li key={step.en}>{isArabic ? step.ar : step.en}</li>
                                  ))}
                                </ol>
                                {playbook.docsUrl ? (
                                  <a
                                    className="inline-flex min-h-11 w-fit items-center gap-1 text-violet-600 underline dark:text-violet-300"
                                    href={playbook.docsUrl}
                                    rel="noopener noreferrer"
                                    target="_blank"
                                  >
                                    {isArabic ? "فتح صفحة المزوّد" : "Open provider page"}
                                    <ExternalLink aria-hidden="true" className="size-3" />
                                  </a>
                                ) : null}
                              </div>
                            ) : null}
                            {(() => {
                      if (!detail) {
                        return null;
                      }
                      return (
                        <div className="flex flex-col gap-1 rounded-md border border-dashed p-2">
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="text-muted-foreground">
                              {isArabic ? "الحساب" : "Account"}
                            </span>
                            <span className="font-medium">
                              {detail.account ??
                                (isArabic ? "لا يوجد حساب محفوظ" : "No stored account")}
                            </span>
                          </div>
                          {detail.accountEmail ? (
                            <p className="text-muted-foreground text-[11px]">
                              {detail.accountEmail}
                            </p>
                          ) : null}
                          {detail.scopes.length > 0 ? (
                            <p className="text-muted-foreground text-[11px]">
                              {isArabic ? "الصلاحيات" : "Scopes"}:{" "}
                              {detail.scopes.join(" · ")}
                            </p>
                          ) : null}
                          {detail.operations.length > 0 ? (
                            <p className="text-muted-foreground text-[11px]">
                              {isArabic ? "قراءات متاحة" : "Reads"}:{" "}
                              {detail.operations
                                .map((operation) =>
                                  isArabic ? operation.titleAr : operation.titleEn
                                )
                                .join(" · ")}
                            </p>
                          ) : null}
                          {detail.lastError ? (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400">
                              {isArabic ? "آخر خطأ" : "Last error"}: {detail.lastError}
                            </p>
                          ) : null}
                          <ConnectorProbeButton
                            canManage={canManage}
                            label={isArabic ? provider.nameAr : provider.name}
                            lang={lang}
                            provider={provider.id}
                          />
                        </div>
                      );
                    })()}
                    {provider.id === "google_calendar" &&
                    !connected &&
                    canManage &&
                    googleDriveConfigured ? (
                      <Link
                        className="text-xs underline"
                        href="/api/integrations/google-drive/connect"
                      >
                        {isArabic
                          ? "ربط التقويم عبر موافقة Google المشتركة"
                          : "Connect Calendar via shared Google consent"}
                      </Link>
                    ) : null}
                    {provider.id === "x" ? (
                      <OAuthConnectionControl
                        allowToken={canManage}
                        canManage={canManage}
                        label="X"
                        lang={lang}
                        provider="x"
                        tokenHint="X user access token"
                      />
                    ) : null}
                    {["slack", "notion", "twilio", "shopify", "tiktok", "whatsapp", "cloudflare"].includes(
                      provider.id
                    )
                      ? (() => {
                          const spec = CONNECTOR_SPECS.find(
                            (entry) => entry.providerId === provider.id
                          );
                          if (!spec) {
                            return null;
                          }
                          return (
                            <TokenConnectionControl
                              canManage={canManage}
                              label={spec.label}
                              lang={lang}
                              provider={provider.id}
                              tokenHint={
                                isArabic
                                  ? spec.credentialHintAr
                                  : spec.credentialHintEn
                              }
                            />
                          );
                        })()
                      : null}
                    {provider.id === "instagram" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Instagram"
                        lang={lang}
                        provider="instagram"
                        tokenHint={
                          isArabic
                            ? "توكن وصول لصفحة فيسبوك/إنستغرام"
                            : "Instagram / Facebook page access token"
                        }
                      />
                    ) : null}
                    {provider.id === "meta" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label={isArabic ? "صفحة فيسبوك" : "Facebook page"}
                        lang={lang}
                        provider="meta"
                        tokenHint={
                          isArabic
                            ? "توكن وصول لصفحة فيسبوك"
                            : "Facebook page access token"
                        }
                      />
                    ) : null}
                    {provider.id === "telegram_bot" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Telegram Bot"
                        lang={lang}
                        provider="telegram_bot"
                        tokenHint={
                          isArabic
                            ? "توكن البوت من @BotFather"
                            : "Bot token from @BotFather"
                        }
                      />
                    ) : null}
                    {provider.id === "stripe" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Stripe"
                        lang={lang}
                        provider="stripe"
                        tokenHint={
                          isArabic
                            ? "مفتاح سترايب مقيّد للقراءة فقط (rk_… أو sk_…)"
                            : "Stripe read-only restricted key (rk_… or sk_…)"
                        }
                      />
                    ) : null}
                    {provider.id === "supabase" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Supabase"
                        lang={lang}
                        provider="supabase"
                        tokenHint={
                          isArabic
                            ? "رمز وصول شخصي من Supabase (sbp_…)"
                            : "Supabase personal access token (sbp_…)"
                        }
                      />
                    ) : null}
                    {provider.id === "improvmx" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="ImprovMX"
                        lang={lang}
                        provider="improvmx"
                        tokenHint={
                          isArabic ? "مفتاح ImprovMX (sk_…)" : "ImprovMX API key (sk_…)"
                        }
                      />
                    ) : null}
                    {provider.id === "google_ads" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Google Ads"
                        lang={lang}
                        provider="ryze"
                        tokenHint={
                          isArabic
                            ? "توكن تجديد Ryze (refresh token)"
                            : "Ryze refresh token"
                        }
                      />
                    ) : null}
                    {provider.id === "telegram_ads" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Telegram Ads"
                        lang={lang}
                        provider="telegram_ads"
                        tokenHint={
                          isArabic
                            ? "توكن Promote API من ads.telegram.org → API"
                            : "Promote API token from ads.telegram.org → API"
                        }
                      />
                    ) : null}
                    {provider.id === "snapchat" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="Snapchat"
                        lang={lang}
                        provider="snapchat"
                        tokenHint={
                          isArabic
                            ? "توكن تسويق سناب (access_token أو access_token|refresh_token)"
                            : "Snap Marketing token (access_token or access_token|refresh_token)"
                        }
                      />
                    ) : null}
                    {provider.id === "linkedin" ? (
                      <TokenConnectionControl
                        canManage={canManage}
                        label="LinkedIn"
                        lang={lang}
                        provider="linkedin"
                        tokenHint={
                          isArabic
                            ? "توكن وصول لعضو لينكدإن"
                            : "LinkedIn member access token"
                        }
                      />
                    ) : null}
                          </div>
                        </details>
                      );
                    })()}
                    {available &&
                    (provider.id === "google_drive" ||
                      provider.id === "gmail") ? (
                      <p className="text-muted-foreground text-[11px]">
                        {isArabic
                          ? "ربط بضغطة: الوكيل يفتح صفحة الموافقة بنفسه ولا تحتاج مفتاحًا."
                          : "One-click: the Agent opens the consent screen, no API key needed."}
                      </p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </div>
        ))}
      </section>
        </div>
      </details>

      <p className="bg-muted text-muted-foreground rounded-md p-4 text-sm">
        {isArabic
          ? "لا يظهر Google Drive وGmail كمتصلين إلا بعد موافقة OAuth وتخزين الرموز مشفّرة لمساحة العمل. البحث والقراءة والإرسال متاحة للوكيل."
          : "Google Drive and Gmail are shown as connected only after OAuth succeeds and tokens are encrypted for this workspace. The Agent can search, read and send from Gmail."}
      </p>
    </main>
  );
}

// The page reads this workspace's connections, so it renders inside the
// caller's tenant transaction.
export default withTenantPage(IntegrationsPage);
