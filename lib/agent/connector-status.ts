import {
  connectorSettingsHref,
  safeReturnPath,
} from "@/lib/integrations/settings-link";

export { safeReturnPath } from "@/lib/integrations/settings-link";

/**
 * One connector vocabulary for the agent, the logs and the chat.
 *
 * Why this exists: in a real chat the catalog listed GitHub, n8n, Vercel, Supabase, Drive and
 * Gmail as connected, and the agent's own check answered "UNKNOWN PROVIDER" for most of them. Two
 * registries disagreed: the catalog read stored rows, while the agent's check knew only the 20
 * key-based connectors. Every provider name now goes through `resolveProviderId`, and every check
 * result is reduced to one of the states below by `connectorStateFrom`, so a badge and a tool
 * result can no longer say different things about the same connection.
 *
 * Pure module: no server imports, so the browser and the unit tests use the same rules.
 */

export const CONNECTOR_STATES = [
  /** A credential is stored for this workspace. Not yet proven by a live call. */
  "CONNECTED",
  /** A live read-only call answered with the provider's own data. */
  "VERIFIED",
  /** Nothing is stored for this workspace: connect it first. */
  "NOT_CONNECTED",
  /** The provider refused the stored credential (HTTP 401, expired or revoked token). */
  "AUTH_EXPIRED",
  /** Stored connection details do not match the provider's required format. */
  "INVALID_CREDENTIAL",
  /** The credential is valid but lacks the scope or repository access (HTTP 403). */
  "PERMISSION_DENIED",
  /** The provider could not be reached, timed out, answered 5xx, or has no read path here. */
  "PROVIDER_UNAVAILABLE",
  /** The call ran and failed for another reason (bad request, unexpected answer). */
  "TOOL_EXECUTION_FAILED",
] as const;

export type ConnectorState = (typeof CONNECTOR_STATES)[number];

export const CONNECTOR_STATE_LABELS: Record<
  ConnectorState,
  { ar: string; en: string }
> = {
  CONNECTED: { ar: "مربوط (غير مُتحقق)", en: "Connected (unverified)" },
  VERIFIED: { ar: "مُتحقق بنداء حي", en: "Verified by a live call" },
  NOT_CONNECTED: { ar: "غير مربوط", en: "Not connected" },
  AUTH_EXPIRED: { ar: "انتهى التفويض", en: "Authorization expired" },
  INVALID_CREDENTIAL: {
    ar: "صحّح بيانات الاتصال",
    en: "Correct connection details",
  },
  PERMISSION_DENIED: { ar: "صلاحية ناقصة", en: "Permission denied" },
  PROVIDER_UNAVAILABLE: { ar: "المزوّد غير متاح", en: "Provider unavailable" },
  TOOL_EXECUTION_FAILED: { ar: "فشل التنفيذ", en: "Tool execution failed" },
};

/**
 * Canonical provider ids. The keys are what the rest of the codebase stores (catalog rows, OAuth
 * rows, token cards); the values are every spelling a model or a user has been seen to use.
 */
const PROVIDER_ALIASES: Record<string, string[]> = {
  github: ["github", "git_hub", "gh", "جيت_هب", "جيتهب", "جيت_هاب"],
  n8n: ["n8n", "n8n_io", "n8nio", "n8n_cloud", "n8n_automation", "أتمتة_n8n"],
  vercel: ["vercel", "فيرسل", "فيرسيل"],
  supabase: ["supabase", "supa_base", "سوبابيس"],
  google_drive: [
    "google_drive",
    "drive",
    "gdrive",
    "googledrive",
    "جوجل_درايف",
    "درايف",
  ],
  gmail: ["gmail", "google_mail", "googlemail", "جيميل", "جي_ميل"],
  google_calendar: ["google_calendar", "calendar", "gcal", "تقويم_جوجل"],
  google_ads: [
    "google_ads",
    "googleads",
    "adwords",
    "google_adwords",
    "جوجل_ادز",
    "إعلانات_جوجل",
  ],
  meta: ["meta", "facebook", "meta_page", "فيسبوك"],
  instagram: ["instagram", "ig", "انستغرام", "انستجرام"],
  linkedin: ["linkedin", "linked_in", "لينكدإن"],
  x: ["x", "twitter", "x_twitter", "تويتر"],
  stripe: ["stripe", "سترايب"],
};

const ALIAS_INDEX = new Map<string, string>();
for (const [canonical, aliases] of Object.entries(PROVIDER_ALIASES)) {
  ALIAS_INDEX.set(canonical, canonical);
  for (const alias of aliases) {
    ALIAS_INDEX.set(alias, canonical);
  }
}

/** Lower-case, trim, and fold spaces, dots and hyphens into underscores. */
export function normalizeProviderKey(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s.\-/]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Map any spelling ("GitHub", "Google Drive", "google-ads", "n8n.io") to the stored id. */
export function resolveProviderId(input: string): string {
  const key = normalizeProviderKey(input);
  return ALIAS_INDEX.get(key) ?? key;
}

/** The providers this task asked to be checked end to end. */
export const PRIORITY_PROVIDERS = [
  "github",
  "n8n",
  "vercel",
  "supabase",
  "google_drive",
  "gmail",
  "google_ads",
] as const;

/** Pull the first HTTP status out of an error such as "provider returned 401". */
export function httpStatusFromText(
  text: string | null | undefined
): number | null {
  if (!text) {
    return null;
  }
  const match = /\b(?:status|returned|HTTP)\s*:?\s*([1-5]\d\d)\b/i.exec(text);
  return match ? Number(match[1]) : null;
}

export interface ConnectorCheck {
  /** ProbeCode from the server probe, or a tool error code. */
  code: string;
  ok?: boolean;
  httpStatus?: number | null;
  error?: string | null;
}

/** The single rule that turns a check into a state. VERIFIED needs `ok` from a live call. */
export function connectorStateFrom(check: ConnectorCheck): ConnectorState {
  const status = check.httpStatus ?? httpStatusFromText(check.error);
  if (check.ok === true && check.code === "ok") {
    return "VERIFIED";
  }
  switch (check.code) {
    case "stored":
      return "CONNECTED";
    case "not_connected":
      return "NOT_CONNECTED";
    case "auth_expired":
      return "AUTH_EXPIRED";
    case "invalid_credentials":
      return "INVALID_CREDENTIAL";
    case "permission_denied":
      return "PERMISSION_DENIED";
    case "network_error":
    case "timeout":
    case "no_probe":
    case "not_configured":
    case "provider_unavailable":
      return "PROVIDER_UNAVAILABLE";
    default:
      break;
  }
  if (status === 403) {
    return "PERMISSION_DENIED";
  }
  if (status === 401 || check.code === "unauthorized") {
    return "AUTH_EXPIRED";
  }
  if (status !== null && status >= 500) {
    return "PROVIDER_UNAVAILABLE";
  }
  return "TOOL_EXECUTION_FAILED";
}

/** States in which the user can fix the problem by connecting or re-authorizing. */
export function needsReauthorization(state: ConnectorState): boolean {
  return (
    state === "NOT_CONNECTED" ||
    state === "AUTH_EXPIRED" ||
    state === "INVALID_CREDENTIAL" ||
    state === "PERMISSION_DENIED"
  );
}

/** Providers whose official consent screen is reached through /api/integrations/<id>/connect. */
const OAUTH_CONNECT = new Set(["github", "vercel", "x", "meta", "linkedin"]);
export type WorkspaceGoogleProvider =
  "gmail" | "google_drive" | "google_calendar";

const googleProducts: Record<WorkspaceGoogleProvider, string> = {
  gmail: "gmail",
  google_drive: "drive",
  google_calendar: "calendar",
};

export function googleConnectUrl(
  provider: WorkspaceGoogleProvider | null,
  returnTo?: string | null,
  access?: "read" | "full"
) {
  const query = new URLSearchParams();
  const back = safeReturnPath(returnTo ?? null);
  if (back) {
    query.set("returnTo", back);
  }
  if (provider) {
    query.set("product", googleProducts[provider]);
  }
  if (access === "read" && provider !== "google_calendar") {
    query.set("access", "read");
  }
  return `/api/integrations/google-drive/connect${query.size ? `?${query}` : ""}`;
}

/**
 * Where the user goes to (re)authorize. OAuth providers start the provider's own consent screen
 * and come back to the chat; key-based providers open their settings card.
 */
export function reauthorizationUrl(
  providerId: string,
  returnTo?: string | null
): string {
  const back = safeReturnPath(returnTo ?? null);
  if (OAUTH_CONNECT.has(providerId)) {
    const query = back ? `?returnTo=${encodeURIComponent(back)}` : "";
    return `/api/integrations/${providerId}/connect${query}`;
  }
  if (
    providerId === "gmail" ||
    providerId === "google_drive" ||
    providerId === "google_calendar"
  ) {
    return googleConnectUrl(providerId, back);
  }
  if (providerId === "tiktok") {
    const query = back ? `?returnTo=${encodeURIComponent(back)}` : "";
    return `/workspace/integrations/tiktok${query}`;
  }
  return connectorSettingsHref(providerId, back);
}

/** Which provider a chat tool talks to. Used for the execution log, never for authorization. */
export function providerForTool(
  toolName: string,
  input?: unknown
): string | null {
  if (input && typeof input === "object" && "providerId" in input) {
    const value = (input as { providerId?: unknown }).providerId;
    if (typeof value === "string" && value.trim()) {
      return resolveProviderId(value);
    }
  }
  const rules: [RegExp, string][] = [
    [/GitHub/, "github"],
    [/GoogleAds/, "google_ads"],
    [/Gmail/, "gmail"],
    [/Drive/, "google_drive"],
    [/Calendar/, "google_calendar"],
    [/N8n/i, "n8n"],
    [/Vercel/, "vercel"],
    [/Supabase/, "supabase"],
    [/Facebook/, "meta"],
    [/Instagram/, "instagram"],
    [/LinkedIn/, "linkedin"],
    [/Snapchat/, "snapchat"],
    [/TelegramAds|TelegramAd/, "telegram_ads"],
    [/Telegram/, "telegram_bot"],
    [/EmailDomain/, "improvmx"],
    [/^(readXProfile|postToX)$/, "x"],
    [/^searchWeb$/, "tavily"],
    [/^browser/, "browser"],
  ];
  for (const [pattern, provider] of rules) {
    if (pattern.test(toolName)) {
      return provider;
    }
  }
  return null;
}

/** The states the in-chat connector panel shows. */
export const PANEL_STATES = [
  "CONNECTED",
  "VERIFIED",
  "EXECUTABLE",
  "AUTH_EXPIRED",
  "INVALID_CREDENTIAL",
  "PERMISSION_DENIED",
  "UNSUPPORTED",
  "NOT_CONFIGURED",
] as const;
export type PanelState = (typeof PANEL_STATES)[number];

export const PANEL_STATE_LABELS: Record<
  PanelState,
  { ar: string; en: string }
> = {
  CONNECTED: { ar: "متصل · لم يُتحقق بعد", en: "Connected · not verified yet" },
  VERIFIED: { ar: "مُتحقق بقراءة حية", en: "Verified" },
  EXECUTABLE: {
    ar: "قابل للتنفيذ · نُفذت أداة بنجاح",
    en: "Executable · a tool ran successfully",
  },
  AUTH_EXPIRED: { ar: "منتهي", en: "Expired" },
  INVALID_CREDENTIAL: {
    ar: "صحّح بيانات الاتصال",
    en: "Correct connection details",
  },
  PERMISSION_DENIED: { ar: "صلاحية مرفوضة", en: "Permission denied" },
  UNSUPPORTED: { ar: "غير مدعوم هنا", en: "Unsupported here" },
  NOT_CONFIGURED: { ar: "يحتاج إعداداً", en: "Setup required" },
};

/**
 * Maps a stored status or a live probe result onto the panel's six states. Only a live read that
 * answered is VERIFIED; a stored credential alone is CONNECTED. A provider with no live read path
 * is UNSUPPORTED rather than "failed", and an unreachable provider stays CONNECTED (the credential
 * may be fine) so the user retries instead of reconnecting for nothing.
 */
export function panelState(input: {
  stored: "connected" | "needs_reconnect" | "invalid_credentials" | "none";
  probe?: { state: ConnectorState; code?: string | null } | null;
  /**
   * When a real agent tool on this provider last succeeded for this workspace. EXECUTABLE needs
   * both: a live read that answered now AND a recorded successful tool run. A token or a passing
   * check alone is never EXECUTABLE.
   */
  executedAt?: string | null;
}): PanelState {
  const probe = input.probe;
  if (probe) {
    if (probe.code === "no_probe") {
      return "UNSUPPORTED";
    }
    switch (probe.state) {
      case "VERIFIED":
        return input.executedAt ? "EXECUTABLE" : "VERIFIED";
      case "AUTH_EXPIRED":
        return "AUTH_EXPIRED";
      case "INVALID_CREDENTIAL":
        return "INVALID_CREDENTIAL";
      case "PERMISSION_DENIED":
        return "PERMISSION_DENIED";
      case "NOT_CONNECTED":
        return "NOT_CONFIGURED";
      default:
        // A transient failure cannot undo a known invalid credential.
        break;
    }
  }
  if (input.stored === "invalid_credentials") {
    return "INVALID_CREDENTIAL";
  }
  if (input.stored === "needs_reconnect") {
    return "AUTH_EXPIRED";
  }
  return input.stored === "connected" ? "CONNECTED" : "NOT_CONFIGURED";
}

/** Only a successful live probe supplies these facts. A saved key alone proves neither. */
export function manualVercelNotice(
  provider: string,
  detail: Record<string, unknown> | undefined,
  lang: "ar" | "en"
) {
  if (
    provider !== "vercel" ||
    detail?.credentialSource !== "workspace" ||
    detail.oneClickAvailable !== false
  ) {
    return null;
  }
  return lang === "ar"
    ? "الاتصال اليدوي يعمل، والربط بضغطة واحدة غير متاح."
    : "The manual connection works. One-click connection is unavailable.";
}

/** Providers the in-chat panel lists, in order. */
export const PANEL_PROVIDERS = [
  "github",
  "gmail",
  "google_drive",
  "google_calendar",
  "google_ads",
  "n8n",
  "vercel",
  "supabase",
] as const;
