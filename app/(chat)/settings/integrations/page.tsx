import { ArrowLeft, ExternalLink, Settings2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ConnectorLogo } from "@/components/connector-logo";
import { ConnectorAccessNotice } from "@/components/connector-access-notice";
import { ConnectorReturnToChat } from "@/components/connector-return-to-chat";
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
import { connectorSettingsHref } from "@/lib/integrations/settings-link";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { safeReturnPath } from "@/lib/integrations/settings-link";

export const metadata: Metadata = {
  title: "Integrations",
};

export default async function IntegrationsPage({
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
    returnTo?: string;
  }>;
}) {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    redirect("/login");
  }
  const displayedOrganizationId = context.organizationId;
  const displayedWorkspaceKey = JSON.stringify([
    context.user.id,
    displayedOrganizationId,
  ]);

  const [lang, params] = await Promise.all([getLang(), searchParams]);
  const isArabic = lang === "ar";
  const returnTo = safeReturnPath(params.returnTo);
  const chatId = returnTo?.startsWith("/chat/") ? returnTo.slice(6) : null;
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
  const googleDriveConfigured = isGoogleDriveConfigured();
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const [entitlements, loadedConnectorDetails, liveStatus] = await Promise.all([
    getWorkspaceEntitlements(context.organizationId, runDb),
    advancedOpen
      ? runDb(() =>
          getConnectorDetails(context.organizationId, context.user.id)
        ).catch(() => null)
      : new Map<string, never>(),
    advancedOpen
      ? getLiveIntegrationStatus(context.organizationId, {
          googleConfigured: googleDriveConfigured,
          runDb,
        }).catch(() => null)
      : null,
  ]);
  const connectorDetails = loadedConnectorDetails ?? new Map<string, never>();
  const statusUnavailable = advancedOpen && liveStatus === null;
  const detailsUnavailable = advancedOpen && loadedConnectorDetails === null;
  const retryHref = focusedProvider
    ? connectorSettingsHref(focusedProvider.id)
    : "/settings/integrations?advanced=1#connector-settings";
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
        ar: `تعذّر بدء ربط ${label}. حدّث الصفحة وتحقق من صلاحياتك في مساحة العمل.`,
        en: `Could not start the ${label} connection. Refresh the page and check your workspace permissions.`,
      },
      unavailable: {
        ar: `الربط بضغطة واحدة مع ${label} غير متاح.`,
        en: `One-click connection to ${label} is unavailable.`,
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

  const canManage = true;

  // A shared grant has one control in the full list. A focused link can
  // manage that same grant without exposing unrelated provider settings.
  function sharedSetup(id: string) {
    if (
      (id === "gmail" || id === "google_calendar" || id === "instagram") &&
      !focusedId
    ) {
      return (
        <Link
          className="inline-flex min-h-11 items-center text-sm underline"
          href={connectorSettingsHref(id)}
          prefetch={false}
        >
          {id === "instagram"
            ? isArabic
              ? "إدارة الربط المشترك مع ميتا"
              : "Manage shared Meta connection"
            : isArabic
              ? "إدارة الربط المشترك مع Google"
              : "Manage shared Google connection"}
        </Link>
      );
    }
    switch (id) {
      case "gmail":
      case "google_calendar":
      case "google_drive":
        return (
          <>
            <div className="flex flex-col gap-1">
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
          </>
        );
      case "n8n":
        return (
          <N8nConnectionControl
            canConnect={entitlements.canConnectIntegrations}
            canManage={canManage}
            lang={lang}
          />
        );
      case "github":
        return (
          <OAuthConnectionControl
            canManage={canManage}
            displayedOrganizationId={displayedOrganizationId}
            key={displayedWorkspaceKey}
            label="GitHub"
            lang={lang}
            provider="github"
            tokenHint="ghp_… / github_pat_…"
          />
        );
      case "vercel":
        return (
          <OAuthConnectionControl
            canManage={canManage}
            displayedOrganizationId={displayedOrganizationId}
            key={displayedWorkspaceKey}
            label="Vercel"
            lang={lang}
            provider="vercel"
            tokenHint="Vercel access token"
          />
        );
      case "meta":
      case "instagram":
        return (
          <>
            <p className="text-muted-foreground text-xs">
              {isArabic
                ? "موافقة ميتا تشمل الصفحات التي تديرها وحساب إنستغرام التجاري المرتبط بها."
                : "Meta consent covers the pages you manage and their linked Instagram business account."}
            </p>
            <OAuthConnectionControl
              canManage={canManage}
              displayedOrganizationId={displayedOrganizationId}
              key={displayedWorkspaceKey}
              label={isArabic ? "ميتا وإنستغرام" : "Meta & Instagram"}
              lang={lang}
              provider="meta"
              tokenHint="EAAG…"
            />
          </>
        );
      case "linkedin":
        return (
          <OAuthConnectionControl
            canManage={canManage}
            displayedOrganizationId={displayedOrganizationId}
            key={displayedWorkspaceKey}
            label="LinkedIn"
            lang={lang}
            provider="linkedin"
            tokenHint="AQV…"
          />
        );
      default:
        return null;
    }
  }

  return (
    <main
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 pt-3 pb-6 sm:gap-6 sm:px-6 sm:pt-6"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      {advancedOpen && (
        <header className="flex flex-col items-start gap-2">
          <Link
            className="text-primary inline-flex min-h-11 items-center gap-2 rounded-lg text-sm hover:underline"
            href="/settings/integrations"
          >
            <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
            {isArabic ? "كل الموصلات" : "All connectors"}
          </Link>
          <h1 className="text-2xl font-semibold md:text-3xl">
            {focusedProvider
              ? isArabic
                ? "إعدادات الربط"
                : "Connection settings"
              : isArabic
                ? "إعدادات متقدمة وأدلة الربط"
                : "Advanced settings and setup guides"}
          </h1>
        </header>
      )}

      {focusedProvider && <ConnectorAccessNotice lang={lang} showUpgrade={!entitlements.isPaid && context.user.type === "regular"} />}

      {focusedId && returnTo && <ConnectorReturnToChat returnTo={returnTo} providerId={advanced === "ryze" ? "ryze" : focusedId} lang={lang} />}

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

      {(statusUnavailable || detailsUnavailable) && (
        <div
          className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 text-sm"
          role="alert"
        >
          <p>
            {statusUnavailable
              ? isArabic
                ? "تعذّر التحقق من حالة الاتصال"
                : "Connection status unavailable"
              : isArabic
                ? "تعذّر تحميل تفاصيل الاتصال"
                : "Connection details unavailable"}
          </p>
          <p className="text-muted-foreground mt-1">
            {isArabic
              ? "تعذّر تحميل بعض البيانات؛ هذا لا يعني أن حساباتك غير مربوطة. أعد المحاولة قبل تغيير بيانات الاتصال."
              : "Some data could not be loaded; this does not mean your accounts are disconnected. Retry before changing connection details."}
          </p>
          <a
            className="mt-2 inline-flex min-h-11 items-center underline"
            href={retryHref}
          >
            {isArabic ? "إعادة المحاولة" : "Retry"}
          </a>
        </div>
      )}

      {!advancedOpen && (
        <section
          aria-label={isArabic ? "دليل الموصلات" : "Connector directory"}
          data-testid="smart-connect-section"
        >
          <SmartConnectCenter
            canConnectIntegrations={entitlements.canConnectIntegrations}
            chatId={chatId}
            lang={lang}
            pageTitle={isArabic ? "الموصلات" : "Connectors"}
          />
        </section>
      )}

      {advancedOpen ? (
        <section
          aria-label={isArabic ? "حالة التكاملات" : "Integration status"}
          className="grid scroll-mt-3 gap-6"
          id="connector-settings"
        >
          <p className="text-muted-foreground text-sm">
            {isArabic
              ? "جرّب اختبار القراءة من بطاقة الخدمة. أي تغيير خارجي يحتاج إلى أداة مفعّلة وصلاحية مناسبة وموافقتك."
              : "Test read access from the service card. External changes require an enabled tool, the right permissions and your approval."}
          </p>
          {Object.entries(grouped).map(([category, items]) => (
            <div className="flex flex-col gap-3" key={category}>
              <h2 className="text-muted-foreground text-sm font-medium">
                {isArabic
                  ? (PROVIDER_CATEGORIES[category]?.ar ?? category)
                  : (PROVIDER_CATEGORIES[category]?.en ?? category)}
              </h2>
              <div
                className={
                  focusedProvider
                    ? "grid gap-3"
                    : "grid items-start gap-3 sm:grid-cols-2"
                }
              >
                {items.map((provider) => {
                  const invalid = liveStatus?.invalidCredentials?.has(
                    provider.id
                  );
                  const needsReconnect =
                    invalid || needsReconnectIds.has(provider.id);
                  const connected =
                    !needsReconnect && connectedIds.has(provider.id);
                  const available = provider.status === "available";
                  return (
                    <article
                      className="flex min-w-0 scroll-mt-24 flex-col gap-2 rounded-lg border p-4 wrap-anywhere"
                      data-provider={provider.id}
                      id={provider.id}
                      key={provider.id}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ConnectorLogo providerId={provider.id} />
                          <h3 className="text-sm font-medium">
                            {isArabic ? provider.nameAr : provider.name}
                          </h3>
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
                          {statusUnavailable
                            ? isArabic
                              ? "الحالة غير متاحة"
                              : "Status unavailable"
                            : connected
                              ? isArabic
                                ? "الربط محفوظ"
                                : "Connection saved"
                              : invalid
                                ? isArabic
                                  ? "صحّح بيانات الاتصال"
                                  : "Correct connection details"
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
                        const lastError = invalid
                          ? isArabic
                            ? "صيغة بيانات الاتصال المحفوظة غير صحيحة"
                            : "Saved connection details have an invalid format"
                          : detail?.lastError;
                        const attention = needsReconnect || Boolean(lastError);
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
                                {isArabic
                                  ? "الإعدادات ودليل الربط"
                                  : "Settings and setup guide"}
                              </span>
                              <span className="text-muted-foreground text-[11px] font-normal">
                                {detail?.account ??
                                  (connected
                                    ? isArabic
                                      ? "الربط محفوظ"
                                      : "Connection saved"
                                    : statusUnavailable
                                      ? isArabic
                                        ? "الحالة غير متاحة"
                                        : "Status unavailable"
                                      : isArabic
                                        ? "غير مربوط"
                                        : "Not connected")}
                              </span>
                            </summary>
                            <div className="flex flex-col gap-3 border-t p-3">
                              {sharedSetup(provider.id)}
                              {playbook ? (
                                <div className="flex flex-col gap-1.5 text-xs">
                                  <p className="font-medium">
                                    {isArabic ? "دليل الربط" : "Setup guide"}
                                    {!playbook.selfServe &&
                                      (isArabic
                                        ? " · يحتاج خطوة منصة"
                                        : " · platform step needed")}
                                  </p>
                                  <p className="text-muted-foreground">
                                    {isArabic
                                      ? playbook.credentialAr
                                      : playbook.credentialEn}
                                  </p>
                                  {playbook.prerequisites.length ? (
                                    <div>
                                      <p className="font-medium">
                                        {isArabic
                                          ? "قبل البدء"
                                          : "Prerequisites"}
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
                                  <p className="font-medium">
                                    {isArabic ? "الخطوات" : "Steps"}
                                  </p>
                                  <ol className="text-muted-foreground list-decimal ps-4">
                                    {playbook.steps.map((step) => (
                                      <li key={step.en}>
                                        {isArabic ? step.ar : step.en}
                                      </li>
                                    ))}
                                  </ol>
                                  <p className="text-muted-foreground">
                                    {isArabic ? "التحقق: " : "Verification: "}
                                    {isArabic
                                      ? playbook.verifyAr
                                      : playbook.verifyEn}
                                  </p>
                                  {playbook.limitsAr || playbook.limitsEn ? (
                                    <p className="text-muted-foreground">
                                      {isArabic
                                        ? "حدود معروفة: "
                                        : "Known limits: "}
                                      {isArabic
                                        ? playbook.limitsAr
                                        : playbook.limitsEn}
                                    </p>
                                  ) : null}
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
                                        {isArabic ? "قراءات متاحة" : "Reads"}:{" "}
                                        {detail.operations
                                          .map((operation) =>
                                            isArabic
                                              ? operation.titleAr
                                              : operation.titleEn
                                          )
                                          .join(" · ")}
                                      </p>
                                    ) : null}
                                    {lastError ? (
                                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                                        {isArabic ? "آخر خطأ" : "Last error"}:{" "}
                                        {lastError}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                        displayedOrganizationId={
                                          context.organizationId
                                        }
                                        key={JSON.stringify([
                                          context.user.id,
                                          context.organizationId,
                                        ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
                                  label={
                                    isArabic ? "صفحة فيسبوك" : "Facebook page"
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
                                  displayedOrganizationId={
                                    context.organizationId
                                  }
                                  key={JSON.stringify([
                                    context.user.id,
                                    context.organizationId,
                                  ])}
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
