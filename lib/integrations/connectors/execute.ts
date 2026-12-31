import "server-only";

import { isUuid } from "@/lib/db/tenant";
import {
  appendAudit,
  getIntegrationTokenBundle,
  getIntegrationUsage,
  type IntegrationTokens,
  markConnectionError,
  recordIntegrationUsage,
} from "@/lib/integrations/catalog";
import { buildHeaders } from "@/lib/integrations/connectors/auth";
import { getConnectorSpec } from "@/lib/integrations/connectors/registry";
import {
  getTokenRenewer,
  renewProviderToken,
} from "@/lib/integrations/connectors/token-refresh";
import type { ConnectorOperation } from "@/lib/integrations/connectors/types";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";
import {
  NotionRefreshError,
  readWithNotionRefresh,
  withNotionConnectionTransaction,
} from "@/lib/integrations/notion/token-refresh";
import type { PersonalCredentialVersion } from "@/lib/integrations/personal-store";
import { guardedFetch } from "@/lib/studio/outbound-guard";

/**
 * The only place connectors touch the network.
 *
 * Every call: resolves the tenant's own encrypted credential for that
 * workspace, refuses writes, enforces the monthly read cap, appends an audit
 * row (never the credential), and counts the read. A provider failure marks the
 * connection so the UI stops claiming it is healthy.
 */
export const CONNECTOR_READ_CAP_PER_MONTH = 2000;

export type ConnectorRunResult =
  | {
      ok: true;
      providerId: string;
      operationId: string;
      status: number;
      summary: unknown;
      count: number | null;
    }
  | {
      ok: false;
      providerId: string;
      operationId: string | null;
      error: string;
      code:
        | "not_configured"
        | "unknown_provider"
        | "unknown_operation"
        | "not_connected"
        | "invalid_credentials"
        | "write_blocked"
        | "usage_limit"
        | "provider_error"
        | "network_error";
    };

function credentialFields(
  raw: string,
  parse: (value: string) => Record<string, string>,
  stored: Record<string, unknown>
) {
  const fields = parse(raw);
  // Values captured at connect time (X user id, Notion workspace, ...) fill any
  // placeholder an operation needs without asking the user again.
  for (const [key, value] of Object.entries(stored)) {
    if (typeof value === "string" && value && !fields[key]) {
      fields[key] = value;
    }
  }
  return fields;
}

function invalidCredentialResult(
  spec: { providerId: string; credentialHintEn: string },
  operationId: string | null
): ConnectorRunResult {
  // A parser may include its input in an exception. Return only the registry's
  // fixed format hint, never the exception or the stored credential.
  return {
    ok: false,
    providerId: spec.providerId,
    operationId,
    code: "invalid_credentials",
    error: `Stored connection details have an invalid format. Reconnect using: ${spec.credentialHintEn}`,
  };
}

function compactRows(rows: unknown[], limit = 5) {
  return rows.slice(0, limit).map((row) => {
    if (!row || typeof row !== "object") {
      return row;
    }
    const entries = Object.entries(row as Record<string, unknown>).filter(
      ([, value]) =>
        value === null ||
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
    return Object.fromEntries(entries.slice(0, 8));
  });
}

function summarize(
  payload: Record<string, unknown>,
  operation: ConnectorOperation
) {
  if (operation.responseKind === "text") {
    const text = String(payload.text ?? "");
    return { preview: text.slice(0, 600), length: text.length };
  }
  if (operation.collectionPath) {
    const value = payload[operation.collectionPath];
    if (Array.isArray(value)) {
      return {
        items: compactRows(value, operation.id === "list_domains" ? 100 : 5),
        count: value.length,
      };
    }
    if (value && typeof value === "object") {
      const nested = Object.values(value as Record<string, unknown>).find(
        (entry) => Array.isArray(entry)
      );
      if (Array.isArray(nested)) {
        return { items: compactRows(nested), count: nested.length };
      }
      return value;
    }
  }
  const keys = Object.keys(payload);
  return Object.fromEntries(
    keys.slice(0, 12).map((key) => [key, payload[key]] as const)
  );
}

async function fetchOperation(
  // Every provider now goes through the outbound guard (#538), so the id no longer picks the client.
  _providerId: string,
  url: string,
  init: RequestInit
): Promise<{ status: number; ok: boolean; body: string; contentType: string }> {
  const response = await guardedFetch(
    url,
    {
      ...init,
      cache: "no-store",
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
    },
    { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
  );
  const contentType = response.headers.get("content-type") ?? "";
  return {
    status: response.status,
    ok: response.ok,
    body: await response.text(),
    contentType,
  };
}

/** The authenticated person's own grant (#539), loaded the way #504 needs for Notion. */
async function loadConnectorTokens(
  scope: { workspaceId: string; userId: string },
  providerId: string,
  runDb: IntegrationDbPhase
) {
  const read = () =>
    getIntegrationTokenBundle(scope.workspaceId, providerId, scope.userId);
  // Other providers keep main's contract: a DB phase that fails to commit propagates.
  if (providerId !== "notion") {
    return { bundle: await runDb(read) };
  }
  try {
    // Notion rotates its refresh token: read in Notion's own independent, committed
    // transaction so a later failure in this request cannot roll back a rotation.
    // As on main: without a UUID person there is no independent tenant transaction to open.
    return {
      bundle: isUuid(scope.userId)
        ? await withNotionConnectionTransaction(scope, read)
        : await runDb(read),
    };
  } catch {
    return { error: "Could not load the connection" };
  }
}

async function recordConnectorError(
  scope: { workspaceId: string; userId: string },
  providerId: string,
  message: string,
  version: PersonalCredentialVersion,
  runDb: IntegrationDbPhase
) {
  const write = () =>
    markConnectionError(
      scope.workspaceId,
      providerId,
      message,
      scope.userId,
      version
    );
  if (providerId !== "notion") {
    await runDb(write);
  } else if (isUuid(scope.userId)) {
    await withNotionConnectionTransaction(scope, write);
  }
}

async function fetchConnectorRead(
  scope: { workspaceId: string; userId: string },
  providerId: string,
  tokens: IntegrationTokens,
  url: string,
  init: RequestInit,
  /** Rebuilds the auth headers from a renewed credential, for one retry after a 401. */
  authFor?: (credential: string) => Record<string, string>,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  if (providerId !== "notion") {
    const first = await fetchOperation(providerId, url, init);
    // A one-click connection's access token is short-lived (HubSpot 30 min, Airtable and
    // Lovable 60): an expired one is renewed with the stored refresh token and retried once,
    // instead of telling the user to reconnect an hour after they connected.
    if (first.status !== 401 || !authFor || !getTokenRenewer(providerId)) {
      return first;
    }
    const fresh = await renewProviderToken(
      providerId,
      scope.workspaceId,
      runDb
    );
    if (!fresh) {
      return first;
    }
    let auth: Record<string, string>;
    try {
      auth = authFor(fresh);
    } catch {
      return first;
    }
    const headers = new Headers(init.headers);
    for (const [key, value] of Object.entries(auth)) {
      headers.set(key, value);
    }
    return fetchOperation(providerId, url, { ...init, headers });
  }
  return readWithNotionRefresh(scope, tokens, (accessToken) => {
    if (!accessToken) {
      return fetchOperation(providerId, url, init);
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    return fetchOperation(providerId, url, { ...init, headers });
  });
}

export async function runConnectorOperation(input: {
  workspaceId: string;
  providerId: string;
  operationId: string;
  userId?: string | null;
  runDb?: IntegrationDbPhase;
  signal?: AbortSignal;
}): Promise<ConnectorRunResult> {
  const spec = getConnectorSpec(input.providerId);
  if (!spec) {
    return {
      ok: false,
      providerId: input.providerId,
      operationId: input.operationId,
      error: "no connector spec for this provider",
      code: "unknown_provider",
    };
  }
  const operation = spec.operations.find(
    (entry) => entry.id === input.operationId
  );
  if (!operation) {
    return {
      ok: false,
      providerId: input.providerId,
      operationId: input.operationId,
      error: `unknown operation; available: ${spec.operations.map((o) => o.id).join(", ")}`,
      code: "unknown_operation",
    };
  }
  if (operation.kind === "write") {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      error: spec.writeStatus,
      code: "write_blocked",
    };
  }

  const runDb = input.runDb ?? inCurrentIntegrationScope;
  const actor = integrationActor(runDb, input.workspaceId);
  if (!actor || (input.userId && input.userId !== actor.userId)) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      code: "not_connected",
      error: "No personal connection for the authenticated user.",
    };
  }
  const scope = { workspaceId: input.workspaceId, userId: actor.userId };
  const connection = await loadConnectorTokens(scope, spec.providerId, runDb);
  if (connection.error) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      error: connection.error,
      code: "network_error",
    };
  }
  const bundle = connection.bundle;
  const tokens = bundle?.tokens;
  const raw = typeof tokens?.accessToken === "string" ? tokens.accessToken : "";
  if (!bundle || !tokens || !raw) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      error: "this provider is not connected for this workspace",
      code: "not_connected",
    };
  }

  const metric = `connector_read_${spec.providerId}`;
  const used = await runDb(() =>
    getIntegrationUsage(input.workspaceId, metric)
  );
  if (used >= CONNECTOR_READ_CAP_PER_MONTH) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      error: `monthly read cap reached (${used}/${CONNECTOR_READ_CAP_PER_MONTH}); wait for the monthly reset or contact support`,
      code: "usage_limit",
    };
  }

  const { accessToken: _token, ...stored } = tokens;
  let fields: Record<string, string>;
  try {
    fields = credentialFields(raw, spec.parse, stored);
  } catch {
    return invalidCredentialResult(spec, operation.id);
  }
  if (
    operation.requiredCredentialField &&
    !fields[operation.requiredCredentialField]
  ) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      error: spec.credentialHintEn,
      code: "not_configured",
    };
  }
  let url: string;
  try {
    url = operation.url(fields);
  } catch {
    return invalidCredentialResult(spec, operation.id);
  }
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "zooka-ai",
    ...buildHeaders(spec, fields),
  };
  const body = operation.body ? operation.body(fields) : undefined;
  if (body && operation.contentType) {
    headers["Content-Type"] = operation.contentType;
  }

  try {
    const result = await fetchConnectorRead(
      scope,
      spec.providerId,
      tokens,
      url,
      {
        method: operation.method,
        signal: input.signal,
        headers,
        body,
      },
      (fresh) =>
        buildHeaders(spec, credentialFields(fresh, spec.parse, stored)),
      runDb
    );
    let payload: Record<string, unknown> | undefined;
    let failure = result.ok ? null : `provider returned ${result.status}`;
    if (!failure && operation.decode) {
      try {
        payload = operation.decode(result.body);
      } catch {
        failure = "Invalid provider response";
      }
    } else if (!failure && operation.mapResponse) {
      try {
        payload = operation.mapResponse(safeJson(result.body));
      } catch (error) {
        failure =
          error instanceof Error
            ? error.message
            : "provider returned an invalid response";
      }
    }

    await runDb(async () => {
      await recordIntegrationUsage(input.workspaceId, metric, 1);
      await appendAudit({
        workspaceId: input.workspaceId,
        providerId: spec.providerId,
        action: `read:${operation.id}`,
        userId: actor.userId,
        detail: { status: result.status, ok: failure === null },
      });
    });

    if (failure !== null) {
      const reason = failure;
      // A Notion 403 is a page-sharing answer, not a broken credential (#504).
      if (
        result.status === 401 ||
        (result.status === 403 && spec.providerId !== "notion")
      ) {
        await recordConnectorError(
          scope,
          spec.providerId,
          reason,
          bundle,
          runDb
        );
      }
      return {
        ok: false,
        providerId: spec.providerId,
        operationId: operation.id,
        error: failure,
        code: "provider_error",
      };
    }

    payload ??=
      operation.responseKind === "text"
        ? { text: result.body }
        : (JSON.parse(result.body) as Record<string, unknown>);
    const summary = summarize(payload, operation);
    const count =
      summary && typeof summary === "object" && "count" in summary
        ? Number((summary as { count: number }).count)
        : null;
    return {
      ok: true,
      providerId: spec.providerId,
      operationId: operation.id,
      status: result.status,
      summary,
      count,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "network error";
    if (error instanceof NotionRefreshError && error.attemptedRead) {
      await runDb(() => recordIntegrationUsage(input.workspaceId, metric, 1));
    }
    await runDb(() =>
      appendAudit({
        workspaceId: input.workspaceId,
        providerId: spec.providerId,
        action: `read_failed:${operation.id}`,
        userId: actor.userId,
        detail: { error: message },
      })
    );
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: operation.id,
      error: message,
      code:
        error instanceof NotionRefreshError && error.kind === "reconnect"
          ? "not_connected"
          : "network_error",
    };
  }
}

/** Proves the stored credential still works, without re-pasting anything. */
export async function verifyConnectorConnection(input: {
  workspaceId: string;
  providerId: string;
  userId?: string | null;
  runDb?: IntegrationDbPhase;
  signal?: AbortSignal;
}): Promise<ConnectorRunResult> {
  const spec = getConnectorSpec(input.providerId);
  if (!spec) {
    return {
      ok: false,
      providerId: input.providerId,
      operationId: null,
      error: "no connector spec for this provider",
      code: "unknown_provider",
    };
  }
  const runDb = input.runDb ?? inCurrentIntegrationScope;
  const actor = integrationActor(runDb, input.workspaceId);
  if (!actor || (input.userId && input.userId !== actor.userId)) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: null,
      code: "not_connected",
      error: "No personal connection for the authenticated user.",
    };
  }
  const scope = { workspaceId: input.workspaceId, userId: actor.userId };
  const connection = await loadConnectorTokens(scope, spec.providerId, runDb);
  if (connection.error) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: null,
      error: connection.error,
      code: "network_error",
    };
  }
  const bundle = connection.bundle;
  const tokens = bundle?.tokens;
  const raw = typeof tokens?.accessToken === "string" ? tokens.accessToken : "";
  if (!bundle || !tokens || !raw) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: null,
      error: "this provider is not connected for this workspace",
      code: "not_connected",
    };
  }
  const { accessToken: _token, ...stored } = tokens;
  let fields: Record<string, string>;
  let url: string;
  try {
    fields = credentialFields(raw, spec.parse, stored);
    url = spec.verify.url(fields);
  } catch {
    return invalidCredentialResult(spec, null);
  }
  try {
    const result = await fetchConnectorRead(
      scope,
      spec.providerId,
      tokens,
      url,
      {
        method: spec.verify.method,
        signal: input.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": "zooka-ai",
          ...buildHeaders(spec, fields),
          ...(spec.verify.contentType
            ? { "Content-Type": spec.verify.contentType }
            : {}),
        },
        body: spec.verify.body?.(fields),
      },
      (fresh) =>
        buildHeaders(spec, credentialFields(fresh, spec.parse, stored)),
      runDb
    );
    if (!result.ok) {
      if (spec.providerId !== "notion" || result.status === 401) {
        await recordConnectorError(
          scope,
          spec.providerId,
          `provider returned ${result.status}`,
          bundle,
          runDb
        );
      }
      return {
        ok: false,
        providerId: spec.providerId,
        operationId: null,
        error: `provider returned ${result.status}`,
        code: "provider_error",
      };
    }
    const described = spec.describe(
      spec.verify.decode
        ? spec.verify.decode(result.body)
        : safeJson(result.body)
    );
    await runDb(() =>
      appendAudit({
        workspaceId: input.workspaceId,
        providerId: spec.providerId,
        action: "verified",
        userId: actor.userId,
        detail: { status: result.status },
      })
    );
    return {
      ok: true,
      providerId: spec.providerId,
      operationId: "verify",
      status: result.status,
      summary: {
        accountId: described.accountId,
        accountName: described.accountName,
        ...described.extra,
      },
      count: null,
    };
  } catch (error) {
    return {
      ok: false,
      providerId: spec.providerId,
      operationId: null,
      error: error instanceof Error ? error.message : "network error",
      code:
        error instanceof NotionRefreshError && error.kind === "reconnect"
          ? "not_connected"
          : "network_error",
    };
  }
}

function safeJson(body: string) {
  try {
    return JSON.parse(body) as Record<string, unknown>;
  } catch {
    return {} as Record<string, unknown>;
  }
}
