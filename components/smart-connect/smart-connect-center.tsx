"use client";

import { connectorSettingsHref } from "@/lib/integrations/settings-link";
import { requestConnectorJson, runConnectionChecks } from "@/lib/integrations/client-request";
import { ChevronDown, Link2, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import { GoogleWorkspaceConsentNotice, googleWorkspaceAccess, googleWorkspaceProvider, isGoogleWorkspaceHandoff } from "@/components/google-workspace-consent-notice";
import { ConnectorAccessNotice } from "@/components/connector-access-notice";
import { ConnectorLogo } from "@/components/connector-logo";
import { toast } from "@/components/toast";
import { TokenConnectionControl } from "@/components/token-connection-control";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { savePendingTask } from "@/lib/agent/pending-task";
import { type ConnectorState, PANEL_STATE_LABELS, type PanelState, panelState } from "@/lib/agent/connector-status";

type ScopeLine = { scope: string; ar: string; en: string; write: boolean };
type Plan = {
  providerId: string;
  method: "oauth" | "api_key" | "webhook" | "mcp";
  connectUrl: string;
  readOnlyConnectUrl: string | null;
  scopes: ScopeLine[];
  readOnlyNote: { ar: string; en: string } | null;
  needsPastedSecret: boolean;
  /** consent: provider approval page · shop: store name, then approval · token: paste a key · advanced: full settings. */
  action?: "consent" | "shop" | "token" | "advanced";
  name?: string | null;
  nameAr?: string | null;
  description?: string | null;
  descriptionAr?: string | null;
  category?: string;
  tokenHint?: { ar: string; en: string; docsUrl: string } | null;
  guide?: {
    credential: { ar: string; en: string };
    prerequisites: { ar: string; en: string }[];
    steps: { ar: string; en: string }[];
  } | null;
};
type Payload = {
  canTest: boolean;
  stored: { connected: string[]; needsReconnect: string[] };
  executable?: Record<string, string>;
  plans: Plan[];
  upcoming?: Pick<Plan, "providerId" | "name" | "nameAr" | "category">[];
  templates: { n8n: unknown; mcp: unknown };
};
type Probe = {
  state: ConnectorState;
  code?: string | null;
  httpStatus?: number | null;
  latencyMs?: number | null;
  account?: string | null;
  checkedAt?: string | null;
  error?: string | null;
};
type ConnectionFilter = "all" | "available" | "connected" | "attention";

const FILTERS = [
  { id: "all", ar: "الكل", en: "All" },
  { id: "available", ar: "غير المرتبطة", en: "Not connected" },
  { id: "connected", ar: "المرتبطة", en: "Connected" },
  { id: "attention", ar: "تحتاج مراجعة", en: "Needs attention" },
] as const;
const FILTER_ORDER = { attention: 0, connected: 1, available: 2 };

function connectionFilter(state: PanelState): Exclude<ConnectionFilter, "all"> {
  switch (state) {
    case "NOT_CONFIGURED":
      return "available";
    case "AUTH_EXPIRED":
    case "INVALID_CREDENTIAL":
    case "PERMISSION_DENIED":
    case "UNSUPPORTED":
      return "attention";
    default:
      return "connected";
  }
}

function setupMethod(plan: Plan, ar: boolean) {
  if (plan.action === "shop") return ar ? "تفويض من متجرك" : "Approve in your store";
  if (plan.action === "token") return ar ? "مفتاح من حسابك" : "Key from your account";
  if (plan.action === "advanced") return ar ? "دليل إعداد خاص بالخدمة" : "Provider setup guide";
  return ar ? METHOD[plan.method].ar : METHOD[plan.method].en;
}


const NAMES: Record<string, string> = {
  github: "GitHub",
  gmail: "Gmail",
  google_drive: "Google Drive",
  google_calendar: "Google Calendar",
  google_ads: "Google Ads",
  n8n: "n8n",
  vercel: "Vercel",
  supabase: "Supabase",
  ryze: "Ryze (MCP)",
};

const CATEGORIES: Record<string, { ar: string; en: string }> = {
  communication: { ar: "التواصل", en: "Communication" },
  social: { ar: "التواصل الاجتماعي", en: "Social" },
  ads: { ar: "الإعلانات", en: "Advertising" },
  dev: { ar: "التطوير", en: "Developer" },
  storage: { ar: "التخزين", en: "Storage" },
  productivity: { ar: "الإنتاجية", en: "Productivity" },
  finance: { ar: "المالية", en: "Finance" },
  travel: { ar: "السفر", en: "Travel" },
  automation: { ar: "الأتمتة", en: "Automation" },
  geo: { ar: "الخرائط", en: "Maps" },
  listing: { ar: "الملف التجاري", en: "Business listing" },
  commerce: { ar: "المتاجر", en: "Commerce" },
};

const METHOD: Record<Plan["method"], { ar: string; en: string }> = {
  oauth: { ar: "تفويض رسمي", en: "OAuth" },
  api_key: { ar: "مفتاح API", en: "API key" },
  webhook: { ar: "Webhook", en: "Webhook" },
  mcp: { ar: "MCP", en: "MCP" },
};

const TONE: Record<PanelState, string> = {
  VERIFIED: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  EXECUTABLE: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  CONNECTED: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  AUTH_EXPIRED: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300",
  INVALID_CREDENTIAL: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300",
  PERMISSION_DENIED: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300",
  UNSUPPORTED: "border-border bg-muted text-muted-foreground",
  NOT_CONFIGURED: "border-border bg-muted text-muted-foreground",
};

/**
 * Smart Connect: one card per provider with one Connect button whose method (OAuth, API key,
 * webhook, MCP) comes from the server. A stored credential is never shown as working: providers
 * with one are checked live as soon as the list opens, and only a live read shows Verified.
 * Before a consent screen the user sees the scopes it asks for, and a read-only option when the
 * provider has one. From a chat, the request in progress is kept and resumed on return.
 */
const googleConsentPlan = (plan: Plan, url: string) =>
  plan.action === "consent" &&
  (["google_drive", "gmail", "google_calendar"].includes(plan.providerId) ||
    isGoogleWorkspaceHandoff(url));

const invalidGoogleConsent = (plan: Plan, url: string) =>
  !googleWorkspaceAccess(url) ||
  googleWorkspaceProvider(url) !== plan.providerId ||
  (url === plan.readOnlyConnectUrl && googleWorkspaceAccess(url) !== "read");

export function SmartConnectCenter({
  canConnectIntegrations,
  chatId,
  lang: pageLang,
}: {
  canConnectIntegrations?: boolean;
  chatId?: string | null;
  lang?: "ar" | "en";
}) {
  const { canConnectIntegrations: billingCanConnect, hasAgentPlan, isGuest, lang: billingLang } = useBilling();
  // The page passes the language it rendered in, so the directory never mixes Arabic and English.
  const lang = pageLang ?? billingLang;
  const ar = lang === "ar";
  const [data, setData] = useState<Payload | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [probes, setProbes] = useState<Record<string, Probe | { forbidden: true }>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [connectionChanges, setConnectionChanges] = useState<Record<string, boolean>>({});
  const [consent, setConsent] = useState<Plan | null>(null);
  const googleAccess = consent && googleWorkspaceAccess(consent.connectUrl);
  const [tokenFor, setTokenFor] = useState<Plan | null>(null);
  const tokenDialogOpener = useRef<HTMLButtonElement | null>(null);
  const [shopFor, setShopFor] = useState<Plan | null>(null);
  const [shop, setShop] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ConnectionFilter>("all");
  const [category, setCategory] = useState("all");
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => { controller.abort(); };
  }, []);

  const canManage = Boolean(data?.canTest) && !isGuest;
  const canConnect = !isGuest && (canConnectIntegrations ?? billingCanConnect);

  const returnTo = chatId ? `/chat/${chatId}` : null;

  useEffect(() => {
    const controller = new AbortController();
    const query = returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : "";
    setLoadError(false);
    requestConnectorJson<Payload>(`/api/integrations/smart-connect${query}`, { cache: "no-store" }, controller.signal)
      .then((response) => (response.ok && response.body ? response.body : Promise.reject(new Error(String(response.status)))))
      .then((body: Payload) => {
        if (!controller.signal.aborted) {
          setData(body);
          setConnectionChanges({});
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true);
      });
    return () => { controller.abort(); };
  }, [returnTo]);

  const test = useCallback(async (provider: string, parentSignal?: AbortSignal) => {
    const signal = parentSignal ?? lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy((current) => ({ ...current, [provider]: true }));
    try {
      const response = await requestConnectorJson<Probe>(
        `/api/integrations/${provider}/probe`,
        { method: "POST", cache: "no-store" },
        signal
      );
      if (signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setProbes((current) => ({ ...current, [provider]: { forbidden: true } }));
        return;
      }
      const body = response.body;
      if (!body?.state) throw new Error("probe response unavailable");
      setProbes((current) => ({ ...current, [provider]: body }));
    } catch {
      if (!signal.aborted) {
        setProbes((current) => ({ ...current, [provider]: { state: "PROVIDER_UNAVAILABLE" } }));
      }
    } finally {
      if (!signal.aborted) setBusy((current) => ({ ...current, [provider]: false }));
    }
  }, []);

  // A credential alone is not "connected": check every stored one live, a few at a time.
  useEffect(() => {
    if (!data?.canTest) return;
    const stored = new Set([...data.stored.connected, ...data.stored.needsReconnect]);
    const queue = data.plans.map((plan) => plan.providerId).filter((id) => stored.has(id));
    const controller = new AbortController();
    void runConnectionChecks(queue, test, controller.signal);
    return () => { controller.abort(); };
  }, [data, test]);

  const go = useCallback(
    (plan: Plan, url: string) => {
      if (googleConsentPlan(plan, url) && invalidGoogleConsent(plan, url)) {
        toast({ type: "error", description: ar ? "اختيار صلاحيات Google غير صالح." : "Invalid Google permission selection." });
        return;
      }
      if (chatId) savePendingTask(chatId, plan.providerId);
      window.location.assign(url);
    },
    [ar, chatId],
  );

  const connect = useCallback(
    (plan: Plan, opener: HTMLButtonElement) => {
      if (googleConsentPlan(plan, plan.connectUrl)) {
        if (invalidGoogleConsent(plan, plan.connectUrl)) {
          toast({ type: "error", description: ar ? "اختيار صلاحيات Google غير صالح." : "Invalid Google permission selection." });
          return;
        }
        setConsent(plan);
        return;
      }
      if (plan.action === "consent") {
        go(plan, plan.connectUrl);
        return;
      }
      if (plan.action === "shop") {
        setShopFor(plan);
        return;
      }
      if (plan.action === "token") {
        tokenDialogOpener.current = opener;
        setTokenFor(plan);
        return;
      }
      if (plan.action === "advanced") {
        go(plan, connectorSettingsHref(plan.providerId, returnTo));
        return;
      }
      if (plan.method === "oauth") {
        setConsent(plan);
        return;
      }
      go(plan, plan.connectUrl);
    },
    [ar, go, returnTo],
  );

  const copy = useCallback(
    async (value: unknown) => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
        toast({ type: "success", description: ar ? "نُسخ القالب." : "Template copied." });
      } catch {
        toast({ type: "error", description: ar ? "تعذّر النسخ." : "Could not copy." });
      }
    },
    [ar],
  );

  const displayName = useCallback(
    (plan: Plan) => (ar ? plan.nameAr : plan.name) ?? plan.name ?? NAMES[plan.providerId] ?? plan.providerId,
    [ar],
  );

  const connectionChanged = (provider: string, connected: boolean) => {
    setConnectionChanges((current) => ({ ...current, [provider]: connected }));
    setProbes(({ [provider]: _previous, ...remaining }) => remaining);
  };

  const stateOf = useCallback(
    (plan: Plan): PanelState => {
      if (!data) return "NOT_CONFIGURED";
      const changed = connectionChanges[plan.providerId];
      if (changed === false) return "NOT_CONFIGURED";
      const result = probes[plan.providerId];
      if (result && "forbidden" in result) return "PERMISSION_DENIED";
      const storedState = changed === true
        ? "connected"
        : data.stored.needsReconnect.includes(plan.providerId)
        ? "needs_reconnect"
        : data.stored.connected.includes(plan.providerId)
          ? "connected"
          : "none";
      return panelState({ stored: storedState, probe: result ?? null, executedAt: data.executable?.[plan.providerId] ?? null });
    },
    [connectionChanges, data, probes],
  );

  const categories = useMemo(() => {
    const seen = new Set<string>();
    for (const plan of data?.plans ?? []) if (plan.category) seen.add(plan.category);
    for (const plan of data?.upcoming ?? []) if (plan.category) seen.add(plan.category);
    return [...seen];
  }, [data]);

  const rows = useMemo(() => {
    const all = data?.plans ?? [];
    const needle = query.trim().toLowerCase();
    return all
      .map((plan) => ({ plan, state: stateOf(plan) }))
      .filter(({ plan, state }) => {
        if (filter !== "all" && connectionFilter(state) !== filter) return false;
        if (category !== "all" && plan.category !== category) return false;
        if (!needle) return true;
        return [plan.providerId, plan.name, plan.nameAr, plan.description, plan.descriptionAr]
          .some((value) => value?.toLowerCase().includes(needle));
      })
      .sort((a, b) => FILTER_ORDER[connectionFilter(a.state)] - FILTER_ORDER[connectionFilter(b.state)]);
  }, [category, data, query, filter, stateOf]);

  const upcoming = (data?.upcoming ?? []).filter((plan) =>
    filter === "all" && (category === "all" || category === plan.category) &&
    [plan.providerId, plan.nameAr, plan.name].some((name) => name?.toLowerCase().includes(query.trim().toLowerCase()))
  );

  if (loadError) {
    return (
      <p className="text-amber-300 text-sm" role="alert">
        {ar ? "تعذّر تحميل مركز الاتصال." : "Could not load Smart Connect."}
      </p>
    );
  }
  if (!data) {
    return <p className="text-muted-foreground text-sm">{ar ? "جارٍ التحميل…" : "Loading…"}</p>;
  }
  const setupRestriction = !canManage
    ? ar ? "سجّل الدخول لربط حساباتك الشخصية وإدارتها." : "Sign in to connect and manage your own accounts."
    : !canConnect
      ? ar ? "الربط غير متاح لهذه المساحة الآن. حدّث الصفحة أو راجع مسؤول المساحة." : "Connections are unavailable for this workspace right now. Refresh the page or contact a workspace admin."
      : null;

  return (
    <div className="flex flex-col gap-3" data-testid="smart-connect-center" dir={ar ? "rtl" : "ltr"}>
      <ConnectorAccessNotice lang={lang} showUpgrade={!isGuest && !hasAgentPlan} />
      <div className="flex flex-col gap-2">
        <div className="grid min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="relative min-w-0">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              aria-label={ar ? "ابحث عن موصل" : "Search connectors"}
              className="min-h-11 w-full rounded-xl border bg-background pe-3 ps-10 text-base sm:text-sm"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={ar ? "ابحث باسم الخدمة" : "Search by service name"}
              type="search"
              value={query}
            />
          </div>
          <select
            aria-label={ar ? "نوع الخدمة" : "Service category"}
            className="min-h-11 min-w-0 rounded-xl border bg-background px-3 text-base sm:text-sm"
            onChange={(event) => setCategory(event.target.value)}
            value={category}
          >
            <option value="all">{ar ? "كل أنواع الخدمات" : "All service categories"}</option>
            {categories.map((key) => (
              <option key={key} value={key}>{CATEGORIES[key]?.[lang] ?? key}</option>
            ))}
          </select>
        </div>
        <div aria-label={ar ? "حالة الاتصال" : "Connection status"} className="flex flex-wrap gap-2" role="group">
          {FILTERS.map(({ id, ar: arabic, en: english }) => (
            <Button
              aria-pressed={filter === id}
              className="min-h-11 rounded-full"
              key={id}
              onClick={() => setFilter(id)}
              size="sm"
              type="button"
              variant={filter === id ? "default" : "outline"}
            >
              {ar ? arabic : english}
            </Button>
          ))}
        </div>
      </div>
      {rows.length === 0 && upcoming.length === 0 && (
        <p className="text-sm text-muted-foreground" role="status">
          {ar ? "لا توجد خدمات تطابق البحث أو عوامل التصفية." : "No services match the search or filters."}
        </p>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {rows.map(({ plan, state }) => {
          const provider = plan.providerId;
          const result = probes[provider];
          const probe = result && !("forbidden" in result) ? result : null;
          const description = (ar ? plan.descriptionAr : plan.description) ?? plan.description;
          const linked = connectionFilter(state) === "connected";
          const reconnect = state === "AUTH_EXPIRED" || state === "INVALID_CREDENTIAL" || state === "PERMISSION_DENIED";
          const guideHref = plan.action === "advanced" && !chatId ? connectorSettingsHref(provider) : null;
          const setupLabel = reconnect
            ? ar ? "إعادة الربط" : "Reconnect"
            : plan.action === "advanced"
              ? ar ? "افتح دليل الإعداد" : "Open setup guide"
              : plan.action === "token"
                ? ar ? "خيارات الربط" : "Connection options"
                : ar ? "ربط" : "Connect";
          const testFailed = probe?.state === "PROVIDER_UNAVAILABLE" && probe.code !== "no_probe";
          return (
            <li className="min-w-0 rounded-2xl border bg-card p-4" data-provider={provider} data-state={state} key={provider}>
              <div className="flex min-w-0 items-start gap-3">
                <ConnectorLogo providerId={provider} size={40} />
                <div className="min-w-0 space-y-1">
                  <h3 className="break-words font-semibold leading-tight">{displayName(plan)}</h3>
                  {description && <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className={`rounded-md border px-2 py-0.5 text-xs ${TONE[state]}`}>
                  {PANEL_STATE_LABELS[state][lang]}
                </span>
                <span className="text-xs text-muted-foreground">{setupMethod(plan, ar)}</span>
              </div>
              <div className="mt-4 space-y-2">
                {linked && data.canTest && (
                  <Button className="min-h-11 w-full" disabled={busy[provider]} onClick={() => void test(provider)} size="sm" variant="outline">
                    {busy[provider] ? (ar ? "جارٍ الاختبار…" : "Testing…") : ar ? "اختبار الاتصال" : "Test connection"}
                  </Button>
                )}
                {!linked && (!setupRestriction || plan.action === "advanced") && (
                  guideHref ? (
                    <Button asChild className="min-h-11 w-full" size="sm">
                      <Link href={guideHref} prefetch={false}>
                        <Link2 aria-hidden="true" />
                        {setupLabel}
                      </Link>
                    </Button>
                  ) : (
                    <Button className="min-h-11 w-full" onClick={(event) => connect(plan, event.currentTarget)} size="sm">
                      <Link2 aria-hidden="true" />
                      {setupLabel}
                    </Button>
                  )
                )}
                {!linked && setupRestriction && plan.action !== "advanced" && (
                  <p className="text-xs text-muted-foreground">{setupRestriction}</p>
                )}
                {testFailed && (
                  <p className="text-xs text-muted-foreground" role="status">
                    {ar ? "تعذّر التحقق الآن. جرّب اختبار الاتصال مجددًا." : "Could not verify now. Try testing the connection again."}
                  </p>
                )}
                {state === "INVALID_CREDENTIAL" && (
                  <p className="text-xs text-muted-foreground" role="status">
                    {ar
                      ? "صيغة بيانات الاتصال المحفوظة غير صحيحة. اختر إعادة الربط لتصحيحها."
                      : "The saved connection details have an invalid format. Choose Reconnect to correct them."}
                    {plan.tokenHint && <> {ar ? plan.tokenHint.ar : plan.tokenHint.en}</>}
                  </p>
                )}
              </div>

              <details className="group mt-2 border-t">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
                  {ar ? "تفاصيل الاتصال" : "Connection details"}
                  <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mb-2 flex flex-wrap gap-2">
                  {linked && (!setupRestriction || plan.action === "advanced") && (
                    <Button className="min-h-11" onClick={(event) => connect(plan, event.currentTarget)} size="sm" variant="outline">
                      {ar ? "إعادة الربط" : "Reconnect"}
                    </Button>
                  )}
                  {reconnect && data.canTest && (
                    <Button className="min-h-11" disabled={busy[provider]} onClick={() => void test(provider)} size="sm" variant="outline">
                      {busy[provider] ? (ar ? "جارٍ الاختبار…" : "Testing…") : ar ? "اختبار الاتصال" : "Test connection"}
                    </Button>
                  )}
                  {plan.action === "consent" && !setupRestriction && (
                    <Button className="min-h-11" onClick={() => setConsent(plan)} size="sm" variant="outline">
                      {ar ? "الصلاحيات وخيارات الربط" : "Permissions and link options"}
                    </Button>
                  )}
                  {state !== "NOT_CONFIGURED" && canManage && (
                    <Button asChild className="min-h-11" size="sm" variant="outline">
                      <a href={connectorSettingsHref(provider, returnTo)} onClick={() => { if (chatId) savePendingTask(chatId, provider); }}>
                        {ar ? "إدارة الاتصال والفصل" : "Manage or disconnect"}
                      </a>
                    </Button>
                  )}
                  {plan.method === "webhook" && (
                    <Button className="min-h-11" onClick={() => void copy(data.templates.n8n)} size="sm" variant="outline">
                      {ar ? "نسخ قالب n8n" : "Copy n8n template"}
                    </Button>
                  )}
                  {plan.method === "mcp" && (
                    <Button className="min-h-11" onClick={() => void copy(data.templates.mcp)} size="sm" variant="outline">
                      {ar ? "نسخ قالب MCP" : "Copy MCP template"}
                    </Button>
                  )}
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-words text-xs" data-testid={`diagnostics-${provider}`}>
                  <dt className="text-muted-foreground">{ar ? "الطريقة" : "Method"}</dt>
                  <dd>{ar ? METHOD[plan.method].ar : METHOD[plan.method].en}</dd>
                  <dt className="text-muted-foreground">{ar ? "الحالة" : "State"}</dt>
                  <dd dir="ltr">{probe?.state ?? state}</dd>
                  <dt className="text-muted-foreground">HTTP</dt>
                  <dd dir="ltr">{probe?.httpStatus ?? "—"}</dd>
                  <dt className="text-muted-foreground">{ar ? "الزمن" : "Latency"}</dt>
                  <dd dir="ltr">{probe?.latencyMs != null ? `${probe.latencyMs} ms` : "—"}</dd>
                  <dt className="text-muted-foreground">{ar ? "الرمز" : "Code"}</dt>
                  <dd dir="ltr">{probe?.code ?? "—"}</dd>
                  <dt className="text-muted-foreground">{ar ? "الحساب" : "Account"}</dt>
                  <dd dir="ltr">{probe?.account ?? "—"}</dd>
                  <dt className="text-muted-foreground">{ar ? "آخر فحص" : "Checked"}</dt>
                  <dd dir="ltr">{probe?.checkedAt ? new Date(probe.checkedAt).toLocaleString() : "—"}</dd>
                  {probe?.error && (
                    <>
                      <dt className="text-muted-foreground">{ar ? "الخطأ" : "Error"}</dt>
                      <dd dir="ltr">{probe.error}</dd>
                    </>
                  )}
                  {!data.canTest && (
                    <dd className="col-span-2 text-muted-foreground">
                      {ar ? "سجّل الدخول لاختبار اتصال حسابك." : "Sign in to test your own connection."}
                    </dd>
                  )}
                  {linked && setupRestriction && plan.action !== "advanced" && (
                    <dd className="col-span-2 text-muted-foreground">{setupRestriction}</dd>
                  )}
                  {plan.readOnlyNote && <dd className="col-span-2 text-muted-foreground">{ar ? plan.readOnlyNote.ar : plan.readOnlyNote.en}</dd>}
                </dl>
              </details>
            </li>
          );
        })}
      </ul>
      {upcoming.length > 0 && (
        <section aria-label={ar ? "قريبًا" : "Coming soon"}>
          <h3 className="mb-2 text-sm font-semibold">{ar ? "قريبًا" : "Coming soon"}</h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {upcoming.map((plan) => (
              <li className="flex items-center gap-3 rounded-xl border p-3" data-provider={plan.providerId} key={plan.providerId}>
                <ConnectorLogo providerId={plan.providerId} size={28} />
                {(ar ? plan.nameAr : plan.name) ?? plan.providerId}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialog onOpenChange={(value) => !value && setConsent(null)} open={Boolean(consent)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" dir={ar ? "rtl" : "ltr"}>
          {consent && (
            <>
              <DialogHeader className="text-start sm:text-start">
                <DialogTitle>
                  {ar ? `ربط ${displayName(consent)}` : `Connect ${displayName(consent)}`}
                </DialogTitle>
                <DialogDescription>
                  {ar
                    ? "ستنتقل إلى شاشة التفويض الرسمية للمزود. هذه الصلاحيات التي ستطلبها، ولن نوسّعها لاحقاً دون طلب جديد منك:"
                    : "You will go to the provider's official consent screen. These are the permissions it asks for; they are never widened without a new request from you:"}
                </DialogDescription>
              </DialogHeader>
              {googleAccess && (
                <GoogleWorkspaceConsentNotice ar={ar} provider={googleWorkspaceProvider(consent.connectUrl)} access={consent.readOnlyConnectUrl ? "choice" : googleAccess} />
              )}
              <ul className="flex flex-col gap-1 text-sm">
                {consent.scopes.length === 0 && (
                  <li className="text-muted-foreground">{ar ? "تُحدَّد على شاشة المزود." : "Set on the provider's screen."}</li>
                )}
                {consent.scopes.map((line) => (
                  <li className="flex items-center justify-between gap-2" key={line.scope}>
                    <span>{ar ? line.ar : line.en}</span>
                    <span className={`rounded border px-1.5 text-[10px] ${line.write ? "border-amber-500/40 text-amber-300" : "border-emerald-500/40 text-emerald-300"}`}>
                      {line.write ? (ar ? "كتابة" : "write") : ar ? "قراءة" : "read"}
                    </span>
                  </li>
                ))}
              </ul>
              {consent.readOnlyNote && <p className="text-muted-foreground text-xs">{ar ? consent.readOnlyNote.ar : consent.readOnlyNote.en}</p>}
              <DialogFooter className="flex-col gap-2 sm:flex-row sm:space-x-0">
                {consent.readOnlyConnectUrl && (
                  <Button className="min-h-11" onClick={() => go(consent, consent.readOnlyConnectUrl as string)} variant="default">
                    {ar ? "قراءة فقط" : "Read only"}
                  </Button>
                )}
                <Button
                  className="min-h-11"
                  onClick={() => go(consent, consent.connectUrl)}
                  variant={consent.readOnlyConnectUrl ? "outline" : "default"}
                >
                  {googleAccess && consent.readOnlyConnectUrl
                    ? googleWorkspaceProvider(consent.connectUrl) === "gmail"
                      ? ar ? "متابعة بالقراءة والإرسال" : "Continue with read and send access"
                      : ar ? "متابعة بالصلاحيات الكاملة" : "Continue with full access"
                    : ar ? "متابعة إلى شاشة التفويض" : "Continue to consent screen"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={(value) => !value && setShopFor(null)} open={Boolean(shopFor)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" dir={ar ? "rtl" : "ltr"}>
          {shopFor && (
            <>
              <DialogHeader className="text-start sm:text-start">
                <DialogTitle>{ar ? `ربط ${displayName(shopFor)}` : `Connect ${displayName(shopFor)}`}</DialogTitle>
                <DialogDescription>
                  {ar
                    ? "اكتب اسم متجرك للانتقال إلى صفحة التفويض الرسمية. بعد الموافقة ستعود إلى زوكا."
                    : "Enter your store name to open the store’s official consent page. After approving, you’ll return to ZOOKA."}
                </DialogDescription>
              </DialogHeader>
              <input
                aria-label={ar ? "اسم المتجر" : "Store name"}
                className="bg-background min-h-11 w-full rounded-lg border px-3 text-base"
                dir="ltr"
                onChange={(event) => setShop(event.target.value)}
                placeholder="mystore.myshopify.com"
                value={shop}
              />
              <ul className="flex flex-col gap-1 text-sm">
                {shopFor.scopes.map((line) => (
                  <li className="flex items-center justify-between gap-2" key={line.scope}>
                    <span>{ar ? line.ar : line.en}</span>
                    <span className="rounded border border-emerald-500/40 px-1.5 text-[10px] text-emerald-300">
                      {line.write ? (ar ? "كتابة" : "write") : ar ? "قراءة" : "read"}
                    </span>
                  </li>
                ))}
              </ul>
              <DialogFooter>
                <Button
                  className="min-h-11"
                  disabled={!shop.trim()}
                  onClick={() => {
                    const back = returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : "";
                    go(shopFor, `/api/integrations/${shopFor.providerId}/connect?shop=${encodeURIComponent(shop.trim())}${back}`);
                  }}
                >
                  {ar ? "متابعة إلى صفحة الموافقة" : "Continue to approval"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={(value) => !value && setTokenFor(null)} open={Boolean(tokenFor)}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
          dir={ar ? "rtl" : "ltr"}
          onCloseAutoFocus={(event) => {
            const opener = tokenDialogOpener.current;
            tokenDialogOpener.current = null;
            if (opener?.isConnected && !opener.disabled) {
              event.preventDefault();
              opener.focus();
            }
          }}
        >
          {tokenFor && (
            <>
              <DialogHeader className="text-start sm:text-start">
                <DialogTitle>{ar ? `خيارات ربط ${displayName(tokenFor)}` : `${displayName(tokenFor)} connection options`}</DialogTitle>
                <DialogDescription>
                  {ar
                    ? "استخدم مفتاح وصول من حسابك أنت في الخدمة. يتحقق زوكا منه قبل حفظه مشفرًا. لا ترسل المفتاح في المحادثة."
                    : "Use an access key from your own service account. Zooka verifies it before storing it encrypted. Do not send the key in chat."}
                </DialogDescription>
              </DialogHeader>
              {tokenFor.guide && (
                <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
                  <p className="font-medium">
                    {ar ? "المطلوب: " : "You need: "}
                    {tokenFor.guide.credential[lang]}
                  </p>
                  {tokenFor.guide.prerequisites.length > 0 && (
                    <ul className="text-muted-foreground list-disc ps-5 text-xs">
                      {tokenFor.guide.prerequisites.map((item) => (
                        <li key={item.en}>{item[lang]}</li>
                      ))}
                    </ul>
                  )}
                  <ol className="list-decimal ps-5 text-xs">
                    {tokenFor.guide.steps.map((step) => (
                      <li className="py-0.5" key={step.en}>
                        {step[lang]}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {tokenFor.tokenHint?.docsUrl && (
                  <a className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" href={tokenFor.tokenHint.docsUrl} rel="noreferrer" target="_blank">
                    {ar ? "طريقة الحصول على المفتاح" : "How to get the key"}
                  </a>
                )}
                <a className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" href={connectorSettingsHref(tokenFor.providerId)}>
                  {ar ? "دليل إعداد الخدمة" : "Provider setup guide"}
                </a>
              </div>
              <TokenConnectionControl
                allowTokenReplacement
                canConnect={canConnect}
                canManage={canManage}
                label={displayName(tokenFor)}
                lang={lang}
                onConnectionChange={(connected) => connectionChanged(tokenFor.providerId, connected)}
                provider={tokenFor.providerId}
                showDisconnect={false}
                tokenHint={tokenFor.tokenHint?.[lang] ?? (ar ? "مفتاح الوصول" : "Access key")}
              />
              {chatId && connectionChanges[tokenFor.providerId] === true && (
                <Button
                  onClick={() => go(tokenFor, `/chat/${chatId}?connected=${encodeURIComponent(tokenFor.providerId)}`)}
                  type="button"
                >
                  {ar ? "متابعة طلبك في المحادثة" : "Continue your request in chat"}
                </Button>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
