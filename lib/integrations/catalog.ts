import "server-only";

import { sql } from "drizzle-orm";
import { adminDb, db } from "@/lib/db/queries";
import { parseWhatsAppCredential } from "@/lib/integrations/connectors/whatsapp";
import {
  decryptGoogleDriveTokens,
  encryptGoogleDriveTokens,
} from "@/lib/integrations/google-drive/crypto";
import { belongsToOtherProject } from "@/lib/integrations/project-isolation";
import { normalizeScopes } from "@/lib/integrations/scopes";

/**
 * Shared integration layer for every provider (Gmail, Drive, Meta, TikTok,
 * n8n, banks, ...). Provider metadata lives in `integration_provider`, the
 * personal secrets in `personal_integration_connection` (AES-256-GCM, same
 * envelope as the Google Drive connection: v1.<nonce>.<tag>.<ciphertext>),
 * and every action is appended to `integration_audit`.
 */

export type ProviderStatus = "available" | "beta" | "coming_soon";

export interface IntegrationProvider {
  id: string;
  name: string;
  nameAr: string;
  category: string;
  description: string | null;
  descriptionAr: string | null;
  authType: string;
  scopes: string[];
  status: ProviderStatus;
  isManaged: boolean;
  capabilities: string[];
  docsUrl: string | null;
  sortOrder: number;
}

export interface WorkspaceIntegration {
  providerId: string;
  displayName: string | null;
  accountEmail: string | null;
  scopes: string[];
  status: "connected" | "expired" | "error" | "revoked";
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  lastError: string | null;
}

export interface IntegrationTokens {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string | number | null;
  tokenType?: string;
  scope?: string;
  [key: string]: unknown;
}

function encryptionKey() {
  const key =
    process.env.TOKEN_ENCRYPTION_KEY ??
    process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY;
  if (!key) {
    throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
  }
  return key;
}

export function encryptTokens(tokens: IntegrationTokens) {
  return encryptGoogleDriveTokens(JSON.stringify(tokens), encryptionKey());
}

export function decryptTokens(value: string): IntegrationTokens {
  return JSON.parse(
    decryptGoogleDriveTokens(value, encryptionKey())
  ) as IntegrationTokens;
}

export async function listProviderCatalog(): Promise<IntegrationProvider[]> {
  const rows = (await db.execute(sql`
    select id, name, name_ar, category, description, description_ar,
           auth_type, scopes, status, is_managed, capabilities, docs_url,
           sort_order
    from integration_provider
    order by sort_order asc, name asc
  `)) as unknown as Record<string, unknown>[];
  return rows.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    nameAr: row.name_ar as string,
    category: row.category as string,
    description: (row.description as string) ?? null,
    descriptionAr: (row.description_ar as string) ?? null,
    authType: row.auth_type as string,
    scopes: normalizeScopes(row.scopes),
    status: row.status as ProviderStatus,
    isManaged: Boolean(row.is_managed),
    capabilities: (row.capabilities as string[]) ?? [],
    docsUrl: (row.docs_url as string) ?? null,
    sortOrder: Number(row.sort_order ?? 100),
  }));
}

// Derive the badge from the current credential on every read. A format error
// happens before any provider call or audit write, so the saved status alone
// can stay "connected" forever. Never return the credential or parser error.
function credentialIssue(providerId: string, encrypted: unknown) {
  if (typeof encrypted !== "string" || !encrypted) {
    return "credential_unavailable";
  }
  let token: unknown;
  try {
    token = decryptTokens(encrypted)?.accessToken;
  } catch {
    return "credential_unavailable";
  }
  if (typeof token !== "string" || !token.trim()) {
    return "invalid_credentials";
  }
  if (providerId === "whatsapp") {
    try {
      parseWhatsAppCredential(token);
    } catch {
      return "invalid_credentials";
    }
  }
  return null;
}

export async function listWorkspaceIntegrations(
  workspaceId: string,
  userId: string | null
): Promise<WorkspaceIntegration[]> {
  const rows = (await db.execute(sql`
    select provider, display_name, account_email, scopes, status, expires_at,
           last_used_at, last_error,
           case when provider = 'whatsapp' and status in ('connected', 'error')
                then encrypted_tokens end as whatsapp_credential
    from integration_connection
    where workspace_id = ${workspaceId} and revoked_at is null
    order by provider asc
  `)) as unknown as Record<string, unknown>[];
  return (
    rows
      .map((row) => {
        const issue =
          row.provider === "whatsapp" &&
          (row.status === "connected" || row.status === "error")
            ? credentialIssue(row.provider, row.whatsapp_credential)
            : null;
        return {
          providerId: row.provider as string,
          displayName: (row.display_name as string) ?? null,
          accountEmail: (row.account_email as string) ?? null,
          scopes: normalizeScopes(row.scopes),
          status: (issue
            ? "error"
            : row.status) as WorkspaceIntegration["status"],
          expiresAt: row.expires_at ? new Date(row.expires_at as string) : null,
          lastUsedAt: row.last_used_at
            ? new Date(row.last_used_at as string)
            : null,
          lastError: issue ?? (row.last_error as string) ?? null,
        };
      })
      // Assets of the other business are read-boundary excluded, never deleted.
      .filter((row) => !belongsToOtherProject(row))
  );
}

export async function saveIntegrationConnection(input: {
  workspaceId: string;
  userId: string;
  providerId: string;
  tokens: IntegrationTokens;
  scopes?: string[] | string | null;
  accountId?: string | null;
  accountEmail?: string | null;
  displayName?: string | null;
  /** Audit compatibility only; ownership is always the authenticated userId. */
  connectedBy?: string | null;
  expiresAt?: Date | null;
}) {
  const encrypted = encryptTokens(input.tokens);
  const expiresAt =
    input.expiresAt ??
    (input.tokens.expiresAt
      ? new Date(input.tokens.expiresAt as string)
      : null);
  await db.execute(sql`
    insert into integration_connection
      (workspace_id, provider, provider_id, display_name, account_email, scopes,
       encrypted_tokens, expires_at, status, connected_by, revoked_at)
    values
      (${input.workspaceId}, ${input.providerId}, ${input.providerId},
       ${input.displayName ?? null}, ${input.accountEmail ?? null},
       ${JSON.stringify(normalizeScopes(input.scopes))}::jsonb, ${encrypted},
       ${expiresAt}, 'connected', ${input.connectedBy ?? null}, null)
    on conflict (workspace_id, provider) do update set
      encrypted_tokens = excluded.encrypted_tokens,
      scopes = excluded.scopes,
      account_email = coalesce(excluded.account_email, integration_connection.account_email),
      display_name = coalesce(excluded.display_name, integration_connection.display_name),
      expires_at = excluded.expires_at,
      status = 'connected',
      revoked_at = null,
      last_error = null,
      updated_at = now()
  `);
  await appendAudit({
    workspaceId: input.workspaceId,
    providerId: input.providerId,
    action: "connected",
    userId: actor.userId,
  });
}

/**
 * The stored credential of an active connection, with its ciphertext, read without touching
 * last_used_at. A renewal keeps the ciphertext as the version it read, so the write that
 * follows can tell whether the connection changed while the provider was being asked.
 */
export async function readActiveTokenSnapshot(
  workspaceId: string,
  providerId: string
): Promise<{ encrypted: string; tokens: IntegrationTokens } | null> {
  const rows = (await db.execute(sql`
    select encrypted_tokens
    from integration_connection
    where workspace_id = ${workspaceId}
      and provider = ${providerId}
      and revoked_at is null
      and status <> 'revoked'
    limit 1
  `)) as unknown as Record<string, unknown>[];
  const encrypted = rows[0]?.encrypted_tokens;
  if (typeof encrypted !== "string" || encrypted.length === 0) {
    return null;
  }
  try {
    return { encrypted, tokens: decryptTokens(encrypted) };
  } catch {
    return null;
  }
}

/**
 * Stores a renewed credential only if the connection is still the one that was read: still
 * active, and holding exactly the ciphertext the renewal started from. It never inserts a row
 * and never clears a revocation, so a disconnect or a new connection made during the provider
 * exchange is never overwritten by an older refresh. Scopes, account and who connected it are
 * left as they are. Returns whether this write won.
 */
export async function replaceTokensIfUnchanged(input: {
  workspaceId: string;
  providerId: string;
  previousEncrypted: string;
  tokens: IntegrationTokens;
  expiresAt: Date | null;
}): Promise<boolean> {
  const rows = (await db.execute(sql`
    update integration_connection
    set encrypted_tokens = ${encryptTokens(input.tokens)},
        expires_at = ${input.expiresAt},
        status = 'connected',
        last_error = null,
        updated_at = now()
    where workspace_id = ${input.workspaceId}
      and provider = ${input.providerId}
      and revoked_at is null
      and status <> 'revoked'
      and encrypted_tokens = ${input.previousEncrypted}
    returning provider
  `)) as unknown as Record<string, unknown>[];
  return rows.length === 1;
}

/**
 * Read-only check used by status badges. Expired or revoked connections need
 * reconnection even if an old token is still stored. Unlike getIntegrationTokens
 * this does not update last_used_at.
 */
export async function hasIntegrationAccessToken(
  workspaceId: string,
  providerId: string,
  userId: string | null
): Promise<boolean> {
  const rows = (await db.execute(sql`
    select encrypted_tokens, status
    from integration_connection
    where workspace_id = ${workspaceId}
      and provider = ${providerId}
      and revoked_at is null
    limit 1
  `)) as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (
    !row ||
    (providerId === "whatsapp" && row.status !== "connected") ||
    row.status === "expired" ||
    row.status === "revoked" ||
    typeof row.encrypted_tokens !== "string"
  ) {
    return false;
  }
  return credentialIssue(providerId, row.encrypted_tokens) === null;
}

/** A refresh uses this exact grant, not whichever account happens to be connected later. */
export async function getIntegrationTokenBundle(
  workspaceId: string,
  providerId: string,
  userId: string | null,
  options?: { recordUse?: boolean }
) {
  const actor = connectorActor(workspaceId, userId);
  const row = await getPersonalIntegrationConnection(actor, providerId);
  if (!row || !actor) return null;
  const tokens = decryptTokens(row.encryptedTokens);
  if (options?.recordUse !== false) {
    await touchPersonalIntegrationConnection(actor, providerId, row);
  }
  return { ...row, tokens };
}

export async function getIntegrationTokens(
  workspaceId: string,
  providerId: string,
  options?: { recordUse?: boolean }
): Promise<IntegrationTokens | null> {
  return (await getIntegrationTokenBundle(workspaceId, providerId, userId, options))?.tokens ?? null;
}

export async function updateIntegrationTokensIfUnchanged(input: {
  workspaceId: string;
  userId: string;
  providerId: string;
  connectionId: string;
  previousEncryptedTokens: string;
  tokens: IntegrationTokens;
  expiresAt: Date | null;
  scopes?: string[] | string | null;
}): Promise<boolean> {
  return replacePersonalIntegrationTokens({
    actor: requireConnectorActor(input.workspaceId, input.userId),
    providerId: input.providerId,
    connectionId: input.connectionId,
    previousEncryptedTokens: input.previousEncryptedTokens,
    encryptedTokens: encryptTokens(input.tokens),
    expiresAt: input.expiresAt,
    scopes: input.scopes,
  });
}

export async function markConnectionError(
  workspaceId: string,
  providerId: string,
  message: string,
  userId: string | null,
  version: PersonalCredentialVersion
) {
  const actor = connectorActor(workspaceId, userId);
  if (!actor) return;
  await markPersonalIntegrationError(actor, providerId, message, version);
}

export async function disconnectIntegration(
  workspaceId: string,
  providerId: string,
  userId: string
): Promise<boolean> {
  const actor = requireConnectorActor(workspaceId, userId);
  const disconnected = await revokePersonalIntegrationConnection(actor, providerId);
  if (disconnected) {
    await appendAudit({ workspaceId, providerId, action: "disconnected", userId: actor.userId });
  }
  return disconnected;
}

export async function recordIntegrationUsage(
  workspaceId: string,
  metric: string,
  amount = 1
) {
  // Usage and audit ledgers are service-only (0057/0058), even when the
  // integration itself is accessed inside a tenant transaction.
  await adminDb().execute(sql`
    insert into usage_counter (workspace_id, metric, period_start, used)
    values (${workspaceId}, ${metric}, date_trunc('month', now())::date, ${amount})
    on conflict (workspace_id, metric, period_start) do update set
      used = usage_counter.used + ${amount}, updated_at = now()
  `);
}

/** Current usage for a metric in the active monthly period (0 when unused). */
export async function getIntegrationUsage(workspaceId: string, metric: string) {
  const rows = (await adminDb().execute(sql`
    select used from usage_counter
    where workspace_id = ${workspaceId}
      and metric = ${metric}
      and period_start = date_trunc('month', now())::date
    limit 1
  `)) as unknown as Record<string, unknown>[];
  const row = rows[0];
  return row ? Number(row.used ?? 0) : 0;
}

export async function appendAudit(input: {
  workspaceId: string;
  providerId: string;
  action: string;
  userId?: string | null;
  detail?: unknown;
}): Promise<boolean> {
  // The audit row is a record of the action, not a step of it: a failed insert (a missing table
  // on a preview, a refused DB password) is logged loudly and the user's action goes on.
  try {
    await adminDb().execute(sql`
      insert into integration_audit (workspace_id, user_id, provider, action, detail)
      values (${input.workspaceId}, ${input.userId ?? null}, ${input.providerId},
              ${input.action}, ${JSON.stringify(input.detail ?? {})}::jsonb)
    `);
    return true;
  } catch (error) {
    const record = (error ?? {}) as { code?: unknown; message?: unknown };
    console.error("integration_audit_write_failed", {
      provider: input.providerId,
      action: input.action,
      code: typeof record.code === "string" ? record.code : undefined,
      message: String(record.message ?? error).slice(0, 200),
    });
    return false;
  }
}
