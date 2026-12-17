import {
  ArrowLeft,
  Cable,
  ChevronDown,
  ExternalLink,
  Settings2,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ConnectorLogo } from "@/components/connector-logo";
import { ConnectorProbeButton } from "@/components/connector-probe-button";
import { GoogleDriveConnectionControl } from "@/components/google-drive-connection-control";
import { GoogleWorkspaceConsentNotice } from "@/components/google-workspace-consent-notice";
import { N8nConnectionControl } from "@/components/n8n-connection-control";
import { OAuthConnectionControl } from "@/components/oauth-connection-control";
import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";
import { TokenConnectionControl } from "@/components/token-connection-control";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withTenantPage } from "@/lib/db/request-tenant";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { getConnectorDetails } from "@/lib/integrations/connectors/detail";
import { CONNECTOR_SPECS } from "@/lib/integrations/connectors/registry";
import { CONNECTOR_TOKEN_PROVIDERS } from "@/lib/integrations/connectors/token-specs";
import { getGoogleDriveCallbackFeedback } from "@/lib/integrations/google-drive/callback-feedback";
import { isGoogleDriveConfigured } from "@/lib/integrations/google-drive/server";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { INTEGRATION_PLAYBOOKS } from "@/lib/integrations/playbooks";
import {
  INTEGRATION_PROVIDERS,
  type IntegrationProvider,
  PROVIDER_CATEGORIES,
} from "@/lib/integrations/providers";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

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
    meta?: string;
    linkedin?: string;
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

  const [lang, params] = await Promise.all([getLang(), searchParams]);
  const isArabic = lang === "ar";
  const {
    googleDrive,
    github,
    vercel,
    x,
    meta,
    linkedin,
    shopify,
    slack,
    notion,
    advanced,
  } = params;
  const providers: IntegrationProvider[] = INTEGRATION_PROVIDERS;
  const setupProviderId = advanced === "ryze" ? "google_ads" : advanced;
  const focusedProvider = providers.find(
    (provider) => provider.id === setupProviderId
  );
  const focusedId = focusedProvider?.id;
  const advancedOpen = advanced === "1" || Boolean(focusedProvider);
  const shows = (...ids: string[]) => !focusedId || ids.includes(focusedId);
  const googleDriveConfigured = isGoogleDriveConfigured();
  const [entitlements, connectorDetails, liveStatus] = await Promise.all([
    getWorkspaceEntitlements(context.organizationId),
    advancedOpen
      ? getConnectorDetails(context.organizationId).catch(
          () => new Map<string, never>()
        )
      : new Map<string, never>(),
    advancedOpen
      ? getLiveIntegrationStatus(context.organizationId, {
          googleConfigured: googleDriveConfigured,
        }).catch(() => null)
      : null,
  ]);
  const oauthFeedback = (() => {
    const entries: [string, string | undefined][] = [
      ["GitHub", github],
      ["Vercel", vercel],
      ["X", x],
      ["Meta", meta],
      ["LinkedIn", linkedin],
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
        ar: `اكتملت خطوة التفويض لـ ${label}. راجع نتيجة اختبار الاتصال في بطاقة الخدمة.`,
        en: `The ${label} authorization step completed. Check the service card for the connection test result.`,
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
        ar: "اكتب اسم متجرك (مثل mystore.myshopify.com) ثم اضغط ربط.",
        en: "Type your store name (like mystore.myshopify.com), then press Connect.",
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
  const connectedIds = liveStatus?.connected ?? new Set<string>();
  const needsReconnectIds = liveStatus?.needsReconnect ?? new Set<string>();
  const googleDriveConnected = connectedIds.has("google_drive");
  const googleNeedsReconnect = [
    "google_drive",
    "gmail",
    "google_calendar",
  ].some((id) => needsReconnectIds.has(id));
  const grouped = (focusedProvider ? [focusedProvider] : providers).reduce<
    Record<string, IntegrationProvider[]>
  >((accumulator, provider) => {
    accumulator[provider.category] = [
      ...(accumulator[provider.category] ?? []),
      provider,
    ];
    return accumulator;
  }, {});

  const canManage =
    context.user.type === "regular" &&
    ["owner", "admin"].includes(context.role);

  return (
    <main
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 pt-3 pb-6 sm:gap-6 sm:px-6 sm:pt-6"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      {focusedProvider ? (
        <header className="border-primary/20 bg-card/80 flex flex-col items-start gap-2 rounded-2xl border p-4 sm:p-6">
          {focusedProvider ? (
            <Link
              className="text-primary inline-flex min-h-11 items-center gap-2 rounded-lg text-sm hover:underline"
              href="/settings/integrations"
            >
              <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {isArabic ? "كل الموصلات" : "All connectors"}
            </Link>
          ) : (
            <span
              aria-hidden="true"
              className="bg-primary/10 text-primary grid size-10 place-items-center rounded-xl"
            >
              <Cable className="size-5" />
            </span>
          )}
          <h1 className="text-2xl font-semibold md:text-3xl">
            {focusedProvider
              ? isArabic
                ? focusedProvider.nameAr
                : focusedProvider.name
              : isArabic
                ? "الموصلات"
                : "Connectors"}
          </h1>
          <p className="text-muted-foreground text-sm">
            {focusedProvider
              ? isArabic
                ? focusedProvider.descriptionAr
                : focusedProvider.description
              : isArabic
                ? "اختر خدمة للربط أو اختبر اتصالًا قائمًا. ستجد طريقة الربط المناسبة لكل خدمة في بطاقتها."
                : "Choose a service to connect or test an existing connection. Each card shows how to get started."}
          </p>
        </header>
      ) : null}

      {feedback && (
        <p
          aria-live="polite"
          className="rounded-md border px-4 py-3 text-sm"
          data-testid="google-drive-callback-feedback"
          role={
            googleDrive === "error" ||
            googleDrive === "unavailable" ||
            googleDrive === "retry"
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

      {!focusedProvider && (
        <section
          aria-label={isArabic ? "دليل الموصلات" : "Connector directory"}
          data-testid="smart-connect-section"
        >
          <SmartConnectCenter
            canConnectIntegrations={entitlements.canConnectIntegrations}
            lang={lang}
            pageTitle={isArabic ? "الموصلات" : "Connectors"}
          />
        </section>
      )}

      {advancedOpen ? (
        <details
          className="group bg-card/60 scroll-mt-3 rounded-xl border"
          id="connector-settings"
          open
        >
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
            <Settings2
              aria-hidden="true"
              className="text-muted-foreground size-4 shrink-0"
            />
            {focusedProvider
              ? isArabic
                ? "إعدادات الربط"
                : "Connection settings"
              : isArabic
                ? "إعدادات متقدمة وأدلة الربط"
                : "Advanced settings and setup guides"}
            <ChevronDown
              aria-hidden="true"
              className="text-muted-foreground ms-auto size-4 shrink-0 group-open:rotate-180"
            />
          </summary>
          <div className="flex flex-col gap-6 p-3 sm:p-4">
            <section
              aria-label={isArabic ? "حالة التكاملات" : "Integration status"}
              className="grid gap-4"
            >
              {shows("google_drive", "gmail", "google_calendar") && (
                <article className="flex flex-col justify-between gap-4 rounded-lg border p-4 sm:flex-row sm:items-center">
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
                        className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300"
                        role="status"
                      >
                        {isArabic
                          ? "تحتاج خدمة واحدة أو أكثر من خدمات Google إلى إعادة الربط. حدّث الاتصال وامنح الصلاحيات اللازمة لمهمتك فقط."
                          : "One or more Google services need to reconnect. Update the connection and grant only the permissions needed for your task."}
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
              )}
              {shows("n8n") && (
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
                  <N8nConnectionControl
                    canConnect={entitlements.canConnectIntegrations}
                    canManage={canManage}
                    lang={lang}
                  />
                </article>
              )}
              {!focusedId && (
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
                                {isArabic
                                  ? " · يحتاج خطوة منصة"
                                  : " · platform step needed"}
                              </span>
                            )}
                          </summary>
                          <div className="mt-2 flex flex-col gap-2 text-sm">
                            <p className="text-muted-foreground">
                              {isArabic ? "الاعتماد: " : "Credential: "}
                              {isArabic
                                ? playbook.credentialAr
                                : playbook.credentialEn}
                            </p>
                            {playbook.prerequisites.length ? (
                              <div>
                                <p className="font-medium">
                                  {isArabic ? "قبل البدء" : "Prerequisites"}
                                </p>
                                <ul className="text-muted-foreground list-disc ps-5">
                                  {playbook.prerequisites.map((item) => (
                                    <li key={item.en}>
                                      {isArabic ? item.ar : item.en}
                                    </li>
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
                                  <li key={step.en}>
                                    {isArabic ? step.ar : step.en}
                                  </li>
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
                                {isArabic
                                  ? playbook.limitsAr
                                  : playbook.limitsEn}
                              </p>
                            ) : null}
                          </div>
                        </details>
                      );
                    })}
                  </div>
                </section>
              )}
              {shows("github", "vercel") && (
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
                    {shows("github") && (
                      <OAuthConnectionControl
                        canManage={canManage}
                        label="GitHub"
                        lang={lang}
                        provider="github"
                        tokenHint="ghp_… / github_pat_…"
                      />
                    )}
                    {shows("vercel") && (
                      <OAuthConnectionControl
                        canManage={canManage}
                        label="Vercel"
                        lang={lang}
                        provider="vercel"
                        tokenHint="Vercel access token"
                      />
                    )}
                  </div>
                </article>
              )}
              {/* Meta and LinkedIn are real OAuth servers, so they get the same one-click path as GitHub
            and Vercel instead of asking the owner to copy a token out of a developer console.
            Instagram is not a separate grant: it is reachable through the pages the Meta consent
            returns, so one button covers both cards below. */}
              {shows("meta", "instagram", "linkedin") && (
                <article className="flex flex-col gap-3 rounded-lg border p-4">
                  <div className="flex flex-col gap-1">
                    <h2 className="font-medium">
                      {isArabic
                        ? "ميتا وإنستغرام ولينكدإن"
                        : "Meta, Instagram & LinkedIn"}
                    </h2>
                    <p className="text-muted-foreground text-sm">
                      {isArabic
                        ? "ربط بضغطة عبر OAuth. موافقة ميتا الواحدة تمنح الصفحات التي تديرها وحساب إنستغرام التجاري المرتبط بها، فلذلك يكفي زر واحد للاثنين. يبقى لصق التوكن متاحًا أسفل الصفحة لمن يفضّل توكنًا يدويًا."
                        : "One-click OAuth. A single Meta consent covers the pages you manage and the Instagram business account linked to them, so one button serves both cards below. Pasting a token stays available further down for anyone who prefers it."}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {shows("meta", "instagram") && (
                      <OAuthConnectionControl
                        canManage={canManage}
                        label={isArabic ? "ميتا وإنستغرام" : "Meta & Instagram"}
                        lang={lang}
                        provider="meta"
                        tokenHint="EAAG…"
                      />
                    )}
                    {shows("linkedin") && (
                      <OAuthConnectionControl
                        canManage={canManage}
                        label="LinkedIn"
                        lang={lang}
                        provider="linkedin"
                        tokenHint="AQV…"
                      />
                    )}
                  </div>
                </article>
              )}
              {Object.entries(grouped).map(([category, items]) => (
                <div className="flex flex-col gap-3" key={category}>
                  <h3 className="text-muted-foreground text-sm font-medium">
                    {isArabic
                      ? (PROVIDER_CATEGORIES[category]?.ar ?? category)
                      : (PROVIDER_CATEGORIES[category]?.en ?? category)}
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {items.map((provider) => {
                      const connected = connectedIds.has(provider.id);
                      const needsReconnect = needsReconnectIds.has(provider.id);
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
                                  : available
                                    ? isArabic
                                      ? "ربط ذاتي"
                                      : "Self-serve"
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
                            {isArabic
                              ? provider.descriptionAr
                              : provider.description}
                          </p>
                          {(() => {
                            const detail = connectorDetails.get(provider.id);
                            const playbook = INTEGRATION_PLAYBOOKS.find(
                              (entry) => entry.providerId === provider.id
                            );
                            const attention =
                              needsReconnect || Boolean(detail?.lastError);
                            if (!detail && !playbook && !available) {
                              return null;
                            }
                            return (
                              <details
                                className="group bg-muted/20 mt-1 rounded-md border [&_summary::-webkit-details-marker]:hidden"
                                data-settings={provider.id}
                                open={attention || focusedId === provider.id}
                              >
                                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-xs font-medium">
                                  <span className="flex items-center gap-1.5">
                                    <Settings2
                                      aria-hidden="true"
                                      className="size-4"
                                    />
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
                                      <p className="text-xs font-medium">
                                        {playbook.connection === "oauth"
                                          ? isArabic
                                            ? "طريقة الربط: موافقة بضغطة (OAuth)"
                                            : "How to connect: one-click consent (OAuth)"
                                          : isArabic
                                            ? "طريقة الحصول على التوكن"
                                            : "How to get the token"}
                                      </p>
                                      <p className="text-muted-foreground">
                                        {isArabic
                                          ? playbook.credentialAr
                                          : playbook.credentialEn}
                                      </p>
                                      <ol className="text-muted-foreground list-decimal ps-4">
                                        {playbook.steps.map((step) => (
                                          <li key={step.en}>
                                            {isArabic ? step.ar : step.en}
                                          </li>
                                        ))}
                                      </ol>
                                      {playbook.docsUrl ? (
                                        <a
                                          className="inline-flex min-h-11 w-fit items-center gap-1 text-violet-600 underline dark:text-violet-300"
                                          href={playbook.docsUrl}
                                          rel="noopener noreferrer"
                                          target="_blank"
                                        >
                                          {isArabic
                                            ? "فتح صفحة المزوّد"
                                            : "Open provider page"}
                                          <ExternalLink
                                            aria-hidden="true"
                                            className="size-3"
                                          />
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
                                              (isArabic
                                                ? "لا يوجد حساب محفوظ"
                                                : "No stored account")}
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
                                            {isArabic
                                              ? "قراءات متاحة"
                                              : "Reads"}
                                            :{" "}
                                            {detail.operations
                                              .map((operation) =>
                                                isArabic
                                                  ? operation.titleAr
                                                  : operation.titleEn
                                              )
                                              .join(" · ")}
                                          </p>
                                        ) : null}
                                        {detail.lastError ? (
                                          <p className="text-[11px] text-amber-600 dark:text-amber-400">
                                            {isArabic
                                              ? "آخر خطأ"
                                              : "Last error"}
                                            : {detail.lastError}
                                          </p>
                                        ) : null}
                                        <ConnectorProbeButton
                                          canManage={canManage}
                                          label={
                                            isArabic
                                              ? provider.nameAr
                                              : provider.name
                                          }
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
                                    <>
                                      <GoogleWorkspaceConsentNotice
                                        access="full"
                                        ar={isArabic}
                                      />
                                      <Link
                                        className="text-xs underline"
                                        href="/api/integrations/google-drive/connect"
                                        prefetch={false}
                                      >
                                        {isArabic
                                          ? "ربط التقويم عبر موافقة Google المشتركة"
                                          : "Connect Calendar via shared Google consent"}
                                      </Link>
                                    </>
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
                                  {provider.id !== "x" &&
                                  Object.hasOwn(
                                    CONNECTOR_TOKEN_PROVIDERS,
                                    provider.id
                                  )
                                    ? (() => {
                                        const spec = CONNECTOR_SPECS.find(
                                          (entry) =>
                                            entry.providerId === provider.id
                                        );
                                        if (!spec) {
                                          return null;
                                        }
                                        return (
                                          <TokenConnectionControl
                                            canConnect={
                                              entitlements.canConnectIntegrations
                                            }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
                                      canManage={canManage}
                                      label={
                                        isArabic
                                          ? "صفحة فيسبوك"
                                          : "Facebook page"
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
                                      canManage={canManage}
                                      label="ImprovMX"
                                      lang={lang}
                                      provider="improvmx"
                                      tokenHint={
                                        isArabic
                                          ? "مفتاح ImprovMX (sk_…)"
                                          : "ImprovMX API key (sk_…)"
                                      }
                                    />
                                  ) : null}
                                  {provider.id === "google_ads" ? (
                                    <TokenConnectionControl
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
                                      canConnect={
                                        entitlements.canConnectIntegrations
                                      }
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
      ) : (
        <Link
          className="hover:bg-muted bg-card/60 flex min-h-12 items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium"
          href="/settings/integrations?advanced=1#connector-settings"
          prefetch={false}
        >
          <Settings2
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0"
          />
          {isArabic
            ? "إعدادات متقدمة وأدلة الربط"
            : "Advanced settings and setup guides"}
          <ArrowLeft
            aria-hidden="true"
            className="text-muted-foreground ms-auto size-4 shrink-0 rotate-180 rtl:rotate-0"
          />
        </Link>
      )}
    </main>
  );
}

// The page reads this workspace's connections, so it renders inside the
// caller's tenant transaction.
export default withTenantPage(IntegrationsPage);
