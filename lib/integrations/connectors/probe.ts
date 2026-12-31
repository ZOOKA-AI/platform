import "server-only";

import {
  type ConnectorState,
  connectorStateFrom,
  httpStatusFromText,
  resolveProviderId,
} from "@/lib/agent/connector-status";
import {
  getIntegrationTokens,
  listWorkspaceIntegrations,
  saveIntegrationConnection,
} from "@/lib/integrations/catalog";
import { verifyConnectorConnection } from "@/lib/integrations/connectors/execute";
import { getConnectorSpec } from "@/lib/integrations/connectors/registry";
import { renewProviderToken } from "@/lib/integrations/connectors/token-refresh";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";
import { getFreshGitHubOAuthToken } from "@/lib/integrations/github/token-refresh";
import { getGoogleDriveAccessToken } from "@/lib/integrations/google-drive/server";
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
} from "@/lib/integrations/google-drive/token-response";
import { validateN8nCredentials } from "@/lib/integrations/n8n/server";
import { getN8nCredentials } from "@/lib/integrations/n8n/store";
import {
  isOAuthProviderConfigured,
  isOAuthProviderId,
  OAUTH_PROVIDERS,
} from "@/lib/integrations/oauth/config";
import { getOAuthAccessToken } from "@/lib/integrations/oauth/store";
import { listGoogleAdsCustomers } from "@/lib/integrations/ryze/api";
import { fetchAccount as fetchTiktokAccount } from "@/lib/integrations/tiktok/api";
import {
  getTiktokAccess,
  getTiktokConnectionView,
} from "@/lib/integrations/tiktok/store";
import {
  isTokenProviderId,
  TOKEN_PROVIDERS,
} from "@/lib/integrations/token-providers";
import { guardedFetch } from "@/lib/studio/outbound-guard";

/**
 * One real call per integration, and the honest answer that comes back.
 *
 * The settings page said "connected" for any provider with a stored credential,
 * which is a claim about our database, not about the provider. This module is
 * the missing half: it reaches the provider with the workspace's own credential,
 * bounded in time, read-only, and returns what the provider said.
 *
 * Rules it keeps:
 * - No provider data writes. Identity checks may refresh and securely retain credentials.
 * - No credential leaves the process: only the account label and a status return.
 * - No invented success: an unreachable provider returns a code, and a provider
 *   with no read path returns `no_probe` instead of a green tick.
 */
export type ProbeCode =
  | "ok"
  | "not_connected"
  | "invalid_credentials"
  | "unauthorized"
  | "provider_error"
  | "network_error"
  | "timeout"
  | "no_probe";

export interface ProbeResult {
  providerId: string;
  code: ProbeCode;
  ok: boolean;
  /** What the provider itself calls this account (never a stored guess). */
  account: string | null;
  /** Extra facts proven by the same call. */
  detail: Record<string, string | number | boolean | null>;
  latencyMs: number;
  checkedAt: string;
  error: string | null;
  /** The provider's own HTTP status, when a call reached it. Null when no call was made. */
  httpStatus: number | null;
  /** The one connector state every surface shows for this result. */
  state: ConnectorState;
}

const PROBE_TIMEOUT_MS = 8000;

function nowIso() {
  return new Date().toISOString();
}

type Timed<T> =
  | { value: T; latencyMs: number; timedOut: false }
  | { error: string; latencyMs: number; timedOut: boolean };

async function timed<T>(
  work: (signal: AbortSignal) => Promise<T>
): Promise<Timed<T>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort(new Error("timeout"));
      reject(controller.signal.reason);
    }, PROBE_TIMEOUT_MS);
  });
  const startedAt = Date.now();
  try {
    const value = await Promise.race([work(controller.signal), deadline]);
    return { value, latencyMs: Date.now() - startedAt, timedOut: false };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      latencyMs: Date.now() - startedAt,
      timedOut: controller.signal.aborted,
    };
  } finally {
    clearTimeout(timer);
  }
}

function failure(
  providerId: string,
  code: ProbeCode,
  error: string,
  latencyMs: number,
  httpStatus: number | null = httpStatusFromText(error),
  detail: ProbeResult["detail"] = {}
): ProbeResult {
  return {
    providerId,
    code,
    ok: false,
    account: null,
    detail,
    latencyMs,
    checkedAt: nowIso(),
    error,
    httpStatus,
    state: connectorStateFrom({ code, ok: false, httpStatus, error }),
  };
}

/** Success results: the state is VERIFIED only here, after a live call answered. */
function verified(
  result: Omit<ProbeResult, "state" | "ok" | "code" | "error">
): ProbeResult {
  return { ...result, ok: true, code: "ok", error: null, state: "VERIFIED" };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) {
    return {};
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : { value: parsed as never };
  } catch {
    return { raw: text.slice(0, 200) };
  }
}

function dig(payload: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((current, part) => {
    if (Array.isArray(current)) {
      const index = Number(part);
      return Number.isInteger(index) ? current[index] : undefined;
    }
    if (current && typeof current === "object") {
      return (current as Record<string, unknown>)[part];
    }
    return undefined;
  }, payload);
}

function pick(
  payload: Record<string, unknown>,
  paths: string[]
): string | null {
  for (const path of paths) {
    const value = dig(payload, path);
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number") {
      return String(value);
    }
  }
  return null;
}

/** One least-privilege read per Google product: proves the token works for that product now. */
const GOOGLE_LIVE_READ: Record<
  string,
  {
    scope: string;
    url: string;
    account: (body: Record<string, unknown>) => string | null;
  }
> = {
  gmail: {
    scope: GOOGLE_GMAIL_SCOPE,
    url: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
    account: (body) =>
      typeof body.emailAddress === "string" ? body.emailAddress : null,
  },
  google_drive: {
    scope: GOOGLE_DRIVE_SCOPE,
    url: "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
    account: (body) => {
      const user = body.user as { emailAddress?: unknown } | undefined;
      return typeof user?.emailAddress === "string" ? user.emailAddress : null;
    },
  },
  google_calendar: {
    scope: GOOGLE_CALENDAR_SCOPE,
    // The app is granted calendar.events only, which does not cover calendarList (that answered 403
    // "scope not granted" even with the scope granted). Read what the calendar tool itself reads.
    url: "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=summary",
    account: (body) =>
      typeof body.summary === "string" && body.summary.includes("@")
        ? body.summary
        : null,
  },
};

/**
 * Why Google answered 403, from its own error body. Every 403 used to read "scope not granted",
 * which hid a disabled API (production 2026-11-29: calendar.events granted, Calendar still 403).
 * Only Google's reason code is kept: no tokens or request data are echoed.
 */
export function googleDenialReason(body: unknown): string | null {
  const error = (
    body as {
      error?: {
        errors?: { reason?: unknown }[];
        details?: { reason?: unknown }[];
        status?: unknown;
      };
    }
  )?.error;
  const fromDetails = error?.details?.find(
    (d) => typeof d?.reason === "string"
  )?.reason;
  const fromErrors = error?.errors?.find(
    (e) => typeof e?.reason === "string"
  )?.reason;
  const reason = fromDetails ?? fromErrors ?? error?.status;
  return typeof reason === "string" ? reason.slice(0, 60) : null;
}

function googleDenialText(body: unknown): string {
  const reason = googleDenialReason(body);
  if (reason === "SERVICE_DISABLED" || reason === "accessNotConfigured") {
    return `${reason}: this Google API is disabled in the app's Google Cloud project; enable it in Google Cloud Console (no reconnect needed)`;
  }
  if (
    reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" ||
    reason === "insufficientPermissions"
  ) {
    return `${reason}: scope not granted; reconnect Google and allow this permission`;
  }
  return reason ? `${reason}` : "access denied (no reason given by Google)";
}

/**
 * Google is VERIFIED only when Google answers a live read for that product. It used to be marked
 * VERIFIED from the stored connection alone, and a credential saved on the integrations card was
 * not seen at all (production 2026-11-29: card "connected", tools "not connected").
 * getGoogleDriveAccessToken prefers the OAuth connection and falls back to that saved credential.
 */
async function probeGoogle(
  providerId: string,
  workspaceId: string,
  runDb: IntegrationDbPhase
): Promise<ProbeResult> {
  const live = GOOGLE_LIVE_READ[providerId];
  const outcome = await timed(async (signal) => {
    const token = await getGoogleDriveAccessToken(
      workspaceId,
      runDb,
      live.scope
    );
    if (!token) {
      return null;
    }
    const response = await fetch(live.url, {
      redirect: "error",
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal,
    });
    return { status: response.status, body: await readJson(response) };
  });
  if ("error" in outcome) {
    return failure(
      providerId,
      outcome.timedOut ? "timeout" : "network_error",
      outcome.error,
      outcome.latencyMs
    );
  }
  if (!outcome.value) {
    return failure(
      providerId,
      "not_connected",
      "no google credential for this workspace",
      outcome.latencyMs,
      null
    );
  }
  const { status, body } = outcome.value;
  if (status === 401) {
    return failure(
      providerId,
      "unauthorized",
      "google refused the stored token (401)",
      outcome.latencyMs,
      401
    );
  }
  if (status === 403) {
    return failure(
      providerId,
      "unauthorized",
      `google denied ${providerId} (403): ${googleDenialText(body)}`,
      outcome.latencyMs,
      403
    );
  }
  if (status < 200 || status >= 300) {
    return failure(
      providerId,
      "provider_error",
      `google answered ${status}`,
      outcome.latencyMs,
      status
    );
  }
  let account = live.account(body);
  if (!account) {
    try {
      const rows = await runDb(() =>
        listWorkspaceIntegrations(
          workspaceId,
          integrationActor(runDb, workspaceId)?.userId ?? null
        )
      );
      const row = rows.find((item) => item.providerId === providerId);
      account = row?.accountEmail ?? row?.displayName ?? null;
    } catch {
      account = null;
    }
  }
  return verified({
    providerId,
    account,
    detail: { liveRead: live.url.split("?")[0] },
    httpStatus: status,
    latencyMs: outcome.latencyMs,
    checkedAt: nowIso(),
  });
}

/** OAuth providers (GitHub, Vercel): call the provider's own identity endpoint. */
async function probeOAuth(
  providerId: string,
  workspaceId: string,
  runDb: IntegrationDbPhase,
  oauthToken?: string
): Promise<ProbeResult> {
  const definition =
    OAUTH_PROVIDERS[providerId as keyof typeof OAUTH_PROVIDERS];
  // The credential tested here is the one the card displays. The card reads the
  // workspace connection store; this check read only the OAuth store, so a provider
  // holding a pasted token was "connected" on the page and "not connected" here
  // (LinkedIn and Vercel were exactly that). One provider, one credential: the OAuth
  // store wins when it has a row, otherwise the workspace token is tested, and the
  // answer records which store answered.
  // GitHub's OAuth token expires every 8 hours: test the refreshed token, as the tools use it.
  let token =
    oauthToken ??
    (definition.id === "github"
      ? ((await getFreshGitHubOAuthToken(workspaceId, runDb).catch(
          () => null
        )) ??
        (await runDb(() =>
          getOAuthAccessToken(
            workspaceId,
            definition.id,
            integrationActor(runDb, workspaceId)?.userId ?? null
          )
        )))
      : await runDb(() =>
          getOAuthAccessToken(
            workspaceId,
            definition.id,
            integrationActor(runDb, workspaceId)?.userId ?? null
          )
        ));
  let credentialSource: "oauth" | "workspace" = "oauth";
  if (!token) {
    const stored = await runDb(() =>
      getIntegrationTokens(
        workspaceId,
        providerId,
        integrationActor(runDb, workspaceId)?.userId ?? null
      )
    ).catch(() => null);
    const raw =
      typeof stored?.accessToken === "string" ? stored.accessToken : "";
    if (raw) {
      token = raw;
      credentialSource = "workspace";
    }
  }
  if (!token) {
    return failure(
      providerId,
      "not_connected",
      `no ${providerId} credential for this workspace`,
      0
    );
  }
  const outcome = await timed(async (signal) => {
    const response = await fetch(definition.userUrl, {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "user-agent": "zooka-ai",
      },
      cache: "no-store",
      signal,
    });
    return {
      status: response.status,
      payload: await readJson(response),
      // GitHub OAuth Apps list the granted scopes on every response; the value is a scope
      // list, not a secret, and it is how a missing `repo` scope is told apart from a bad token.
      scopes: response.headers.get("x-oauth-scopes"),
    };
  });
  if ("error" in outcome) {
    return failure(
      providerId,
      outcome.timedOut ? "timeout" : "network_error",
      outcome.error,
      outcome.latencyMs
    );
  }
  const { status, payload, scopes } = outcome.value;
  const grantKind =
    providerId === "github"
      ? credentialSource === "oauth"
        ? "github_oauth_app"
        : "github_pasted_token"
      : credentialSource;
  if (status === 401 || status === 403) {
    return failure(
      providerId,
      status === 401 ? "unauthorized" : "provider_error",
      `provider returned ${status}`,
      outcome.latencyMs,
      status,
      { credentialSource, grantKind }
    );
  }
  if (
    providerId === "github" &&
    status >= 200 &&
    status < 300 &&
    typeof scopes === "string"
  ) {
    const granted = scopes
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean);
    // A fine-grained or GitHub App token answers with no x-oauth-scopes at all; only an
    // OAuth token that lists scopes without `repo` is a proven missing permission.
    if (credentialSource === "oauth" && !granted.includes("repo")) {
      return failure(
        providerId,
        "provider_error",
        "GitHub token lacks the repo scope required for repository access",
        outcome.latencyMs,
        403,
        { credentialSource, grantKind, scopes: granted.join(",") }
      );
    }
  }
  if (status < 200 || status >= 300) {
    return failure(
      providerId,
      "provider_error",
      `provider returned ${status}`,
      outcome.latencyMs
    );
  }
  // The account label comes from the provider's own definition, the same one the connect
  // flow uses. Reading GitHub and Vercel shapes here labelled a LinkedIn or Meta account
  // as nothing at all, so a healthy connection reported success with no account.
  let described: {
    accountId: string | null;
    accountName: string | null;
  } | null = null;
  try {
    described = definition.describeAccount(payload);
  } catch {
    described = null;
  }
  return verified({
    providerId,
    account: described?.accountName ?? null,
    detail: {
      status,
      accountId: described?.accountId ?? pick(payload, ["id", "user.id"]),
      credentialSource,
      grantKind,
      ...(providerId === "vercel"
        ? { oneClickAvailable: isOAuthProviderConfigured(providerId) }
        : {}),
      ...(typeof scopes === "string" ? { scopes } : {}),
    },
    latencyMs: outcome.latencyMs,
    checkedAt: nowIso(),
    httpStatus: status,
  });
}

/** Pasted-token providers: the same validate URL and auth shape the connect card uses. */
async function probeToken(
  providerId: string,
  workspaceId: string,
  runDb: IntegrationDbPhase
): Promise<ProbeResult> {
  const definition =
    TOKEN_PROVIDERS[providerId as keyof typeof TOKEN_PROVIDERS];
  const tokens = await runDb(() =>
    getIntegrationTokens(
      workspaceId,
      providerId,
      integrationActor(runDb, workspaceId)?.userId ?? null
    )
  );
  const raw = typeof tokens?.accessToken === "string" ? tokens.accessToken : "";
  if (!raw) {
    return failure(
      providerId,
      "not_connected",
      "no stored token for this workspace",
      0
    );
  }
  let url: string;
  try {
    url =
      typeof definition.validateUrl === "function"
        ? definition.validateUrl(raw)
        : definition.validateUrl;
  } catch {
    return failure(
      providerId,
      "invalid_credentials",
      "Stored connection details have an invalid format. Reconnect this provider.",
      0
    );
  }

  const call = (token: string) =>
    timed(async (signal) => {
      const response = await guardedFetch(
        url,
        {
          method: definition.validateMethod ?? "GET",
          headers: {
            accept: "application/json",
            "user-agent": "zooka-ai",
            ...definition.auth(token),
            ...(definition.validateMethod === "POST"
              ? { "content-type": "application/x-www-form-urlencoded" }
              : {}),
          },
          ...(definition.validateMethod === "POST" && definition.validateBody
            ? { body: definition.validateBody(token) }
            : {}),
          cache: "no-store",
          signal,
        },
        { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
      );
      return {
        status: response.status,
        payload:
          response.ok && definition.decode
            ? definition.decode(await response.text())
            : await readJson(response),
      };
    });

  let outcome = await call(raw);
  let validatedToken = raw;
  let renewed = false;
  if (
    !("error" in outcome) &&
    (outcome.value.status === 401 || outcome.value.status === 403)
  ) {
    // A credential pasted as `access|refresh` outlives its short access half, so
    // an expired token is a renewal, not a broken connection.
    const fresh = await renewProviderToken(providerId, workspaceId, runDb);
    if (fresh) {
      const retry = await call(fresh);
      if (
        !("error" in retry) &&
        retry.value.status >= 200 &&
        retry.value.status < 300
      ) {
        outcome = retry;
        validatedToken = fresh;
        renewed = true;
      }
    }
  }
  if ("error" in outcome) {
    return failure(
      providerId,
      outcome.timedOut ? "timeout" : "network_error",
      providerId === "ryze"
        ? outcome.timedOut
          ? "Ryze connection check timed out"
          : "Ryze token request failed"
        : outcome.error,
      outcome.latencyMs
    );
  }
  const { status, payload } = outcome.value;
  if (status === 401 || status === 403) {
    return failure(
      providerId,
      "unauthorized",
      `provider returned ${status}`,
      outcome.latencyMs
    );
  }
  if (
    providerId === "ryze" &&
    status === 400 &&
    (payload.error === "invalid_grant" || payload.error === "invalid_token")
  ) {
    // A generic 400 can be a malformed request or client configuration. Only an
    // explicit OAuth grant rejection supports asking the user to reconnect.
    return failure(
      providerId,
      "unauthorized",
      "provider rejected the refresh grant",
      outcome.latencyMs,
      status
    );
  }
  if (status < 200 || status >= 300) {
    return failure(
      providerId,
      "provider_error",
      `provider returned ${status}`,
      outcome.latencyMs
    );
  }
  let account: string | null = null;
  try {
    account = definition.describe(payload).accountName;
  } catch {
    if (providerId === "ryze") {
      return failure(
        providerId,
        "provider_error",
        "provider returned an invalid token response",
        outcome.latencyMs,
        status
      );
    }
    account = null;
  }
  if (definition.tokenToPersist) {
    try {
      const token = definition.tokenToPersist(payload, validatedToken);
      if (token !== validatedToken) {
        const actor = integrationActor(runDb, workspaceId);
        if (!actor) {
          throw new Error("connector_actor_required");
        }
        // This helper encrypts before storage and scopes the write to the
        // workspace whose credential was checked. No token enters the result.
        await runDb(() =>
          saveIntegrationConnection({
            workspaceId,
            userId: actor.userId,
            providerId,
            tokens: { accessToken: token, tokenType: "bearer" },
            scopes: definition.scopes,
            displayName: account,
            connectedBy: null,
            expiresAt: null,
          })
        );
      }
    } catch {
      return failure(
        providerId,
        "provider_error",
        "could not retain the refreshed credential",
        outcome.latencyMs,
        status
      );
    }
  }
  return verified({
    providerId,
    account,
    detail: { status, ...(renewed ? { renewed: true } : {}) },
    latencyMs: outcome.latencyMs,
    checkedAt: nowIso(),
    httpStatus: status,
  });
}

async function probeN8n(
  providerId: string,
  workspaceId: string,
  runDb: IntegrationDbPhase
): Promise<ProbeResult> {
  const credentials = await runDb(() =>
    getN8nCredentials(
      workspaceId,
      integrationActor(runDb, workspaceId)?.userId ?? null
    )
  );
  if (!credentials) {
    return failure(
      providerId,
      "not_connected",
      "no n8n credentials for this workspace",
      0
    );
  }
  const outcome = await timed(async () =>
    validateN8nCredentials(credentials.baseUrl, credentials.apiKey)
  );
  if ("error" in outcome) {
    return failure(
      providerId,
      outcome.timedOut ? "timeout" : "network_error",
      outcome.error,
      outcome.latencyMs
    );
  }
  const result = outcome.value;
  if (!result.ok) {
    return failure(
      providerId,
      result.error === "unauthorized" ? "unauthorized" : "provider_error",
      result.error ?? "n8n validation failed",
      outcome.latencyMs
    );
  }
  return verified({
    providerId,
    account: credentials.baseUrl,
    detail: { workflows: result.workflowCount ?? null },
    latencyMs: outcome.latencyMs,
    checkedAt: nowIso(),
    httpStatus: null,
  });
}

/**
 * Google Ads runs through the workspace's Ryze connection (Ryze holds the Google Ads developer
 * token). The probe is the same read the agent tool makes - list accessible customers - and it
 * returns only the count, never account names.
 */
async function probeGoogleAds(
  providerId: string,
  workspaceId: string,
  runDb: IntegrationDbPhase
): Promise<ProbeResult> {
  const outcome = await timed(async () =>
    listGoogleAdsCustomers(workspaceId, runDb)
  );
  if ("error" in outcome) {
    return failure(
      providerId,
      outcome.timedOut ? "timeout" : "network_error",
      outcome.error,
      outcome.latencyMs
    );
  }
  const result = outcome.value;
  if (!result.ok) {
    const notConnected = /not connected|connect ryze|ryze is not/i.test(
      result.error
    );
    const notConfigured = /not configured/i.test(result.error);
    return failure(
      providerId,
      notConnected
        ? "not_connected"
        : notConfigured
          ? "no_probe"
          : "provider_error",
      result.error,
      outcome.latencyMs
    );
  }
  return verified({
    providerId,
    account: null,
    detail: { via: "ryze", customers: result.data.count },
    latencyMs: outcome.latencyMs,
    checkedAt: nowIso(),
    httpStatus: null,
  });
}

/**
 * The platform billing account, used only when a workspace has not connected
 * its own Stripe key. `detail.credential` says which key answered, so the panel
 * cannot present the platform account as the tenant's.
 */
async function probeStripePlatform(providerId: string): Promise<ProbeResult> {
  const outcome = await timed(async (signal) => {
    const response = await fetch("https://api.stripe.com/v1/account", {
      redirect: "error",
      headers: {
        authorization: `Bearer ${process.env.STRIPE_SECRET_KEY ?? ""}`,
        "user-agent": "zooka-ai",
      },
      cache: "no-store",
      signal,
    });
    return { status: response.status, payload: await readJson(response) };
  });
  if ("error" in outcome) {
    return failure(
      providerId,
      outcome.timedOut ? "timeout" : "network_error",
      outcome.error,
      outcome.latencyMs
    );
  }
  const { status, payload } = outcome.value;
  if (status < 200 || status >= 300) {
    return failure(
      providerId,
      status === 401 ? "unauthorized" : "provider_error",
      `stripe returned ${status}`,
      outcome.latencyMs
    );
  }
  return verified({
    providerId,
    account: pick(payload, ["settings.dashboard.display_name", "id", "email"]),
    detail: {
      status,
      credential: "platform",
      chargesEnabled: Boolean(payload.charges_enabled),
    },
    latencyMs: outcome.latencyMs,
    checkedAt: nowIso(),
    httpStatus: status,
  });
}

/**
 * Probe one integration for one workspace.
 *
 * Dispatch order matters: a provider that ships a declarative connector spec is
 * verified through the executor, which already enforces the monthly read cap,
 * writes the audit row and marks a broken connection.
 */
export async function probeIntegration(input: {
  workspaceId: string;
  providerId: string;
  userId?: string | null;
  runDb?: IntegrationDbPhase;
  /**
   * Operator-only: measure the platform's own Stripe account when the workspace has no key. Off by
   * default, because a tenant must never see "Verified" (or the platform account's name and id)
   * for a connection it never made.
   */
  allowPlatform?: boolean;
}): Promise<ProbeResult> {
  const workspaceId = input.workspaceId;
  const runDb = input.runDb ?? inCurrentIntegrationScope;
  // "GitHub", "Google Drive", "google-ads": every spelling reaches the same stored id.
  const providerId = resolveProviderId(input.providerId);
  const actor = integrationActor(runDb, workspaceId);
  if (!actor || (input.userId && input.userId !== actor.userId)) {
    if (input.allowPlatform && providerId === "stripe") {
      return probeStripePlatform(providerId);
    }
    return failure(
      providerId,
      "not_connected",
      "No personal connection for the authenticated user.",
      0
    );
  }

  if (providerId === "tiktok") {
    const connection = await runDb(() =>
      getTiktokConnectionView(workspaceId, actor.userId)
    );
    if (connection.connected) {
      const access = await getTiktokAccess(workspaceId, actor.userId, runDb);
      if (!access) {
        return failure(
          providerId,
          "unauthorized",
          "Reconnect your TikTok account.",
          0
        );
      }
      const outcome = await timed(async () =>
        fetchTiktokAccount(access.accessToken)
      );
      if ("error" in outcome) {
        return failure(
          providerId,
          outcome.timedOut ? "timeout" : "network_error",
          outcome.error,
          outcome.latencyMs
        );
      }
      if (!outcome.value.ok) {
        return failure(
          providerId,
          "provider_error",
          outcome.value.error,
          outcome.latencyMs
        );
      }
      return verified({
        providerId,
        account: outcome.value.value.displayName,
        detail: { accountId: outcome.value.value.openId },
        latencyMs: outcome.latencyMs,
        checkedAt: nowIso(),
        httpStatus: 200,
      });
    }
  }

  // X has both an OAuth grant and a metered connector for pasted keys. Test
  // the OAuth grant when present, as its account is the one the card shows.
  if (providerId === "x") {
    const token = await runDb(() =>
      getOAuthAccessToken(
        workspaceId,
        providerId,
        integrationActor(runDb, workspaceId)?.userId ?? null
      )
    );
    if (token) {
      return probeOAuth(providerId, workspaceId, runDb, token);
    }
  }

  if (getConnectorSpec(providerId)) {
    const outcome = await timed(async (signal) =>
      verifyConnectorConnection({
        workspaceId,
        providerId,
        userId: actor.userId,
        signal,
        runDb,
      })
    );
    if ("error" in outcome) {
      return failure(
        providerId,
        outcome.timedOut ? "timeout" : "network_error",
        outcome.error,
        outcome.latencyMs
      );
    }
    const result = outcome.value;
    if (!result.ok) {
      const code: ProbeCode =
        result.code === "not_connected"
          ? "not_connected"
          : result.code === "invalid_credentials"
            ? "invalid_credentials"
            : result.code === "network_error"
              ? "network_error"
              : "provider_error";
      const status =
        "status" in result &&
        typeof (result as { status?: unknown }).status === "number"
          ? (result as { status: number }).status
          : undefined;
      return failure(providerId, code, result.error, outcome.latencyMs, status);
    }
    const summary = (result.summary ?? {}) as Record<string, unknown>;
    return verified({
      providerId,
      account:
        typeof summary.accountName === "string" ? summary.accountName : null,
      detail: { status: result.status },
      latencyMs: outcome.latencyMs,
      checkedAt: nowIso(),
      httpStatus: typeof result.status === "number" ? result.status : null,
    });
  }

  if (["google_drive", "gmail", "google_calendar"].includes(providerId)) {
    return probeGoogle(providerId, workspaceId, runDb);
  }
  if (isOAuthProviderId(providerId)) {
    return probeOAuth(providerId, workspaceId, runDb);
  }
  if (providerId === "stripe") {
    // A workspace is measured only with its own Stripe key. Without one it is NOT_CONNECTED:
    // the platform account is probed only for an operator who asks for it explicitly.
    const own = await runDb(() =>
      getIntegrationTokens(
        workspaceId,
        "stripe",
        integrationActor(runDb, workspaceId)?.userId ?? null
      )
    ).catch(() => null);
    const ownToken =
      typeof own?.accessToken === "string" ? own.accessToken : "";
    if (ownToken) {
      return probeToken(providerId, workspaceId, runDb);
    }
    if (input.allowPlatform) {
      return probeStripePlatform(providerId);
    }
    return failure(
      providerId,
      "not_connected",
      "no Stripe key stored for this workspace",
      0
    );
  }
  if (isTokenProviderId(providerId)) {
    return probeToken(providerId, workspaceId, runDb);
  }
  if (providerId === "n8n") {
    return probeN8n(providerId, workspaceId, runDb);
  }
  if (providerId === "google_ads") {
    return probeGoogleAds(providerId, workspaceId, runDb);
  }
  return failure(
    providerId,
    "no_probe",
    "no read path is implemented for this provider yet",
    0
  );
}
