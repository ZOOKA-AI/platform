import "server-only";

import { belongsToOtherProject } from "@/lib/integrations/project-isolation";
import { connectorActor, requireConnectorActor } from "@/lib/integrations/actor";
import {
  getPersonalIntegrationConnection, listPersonalIntegrationConnections,
  savePersonalIntegrationConnection, replacePersonalIntegrationTokens,
  touchPersonalIntegrationConnection, markPersonalIntegrationError,
  revokePersonalIntegrationConnection,
  type PersonalCredentialVersion,
} from "@/lib/integrations/personal-store";

export type { PersonalCredentialVersion } from "@/lib/integrations/personal-store";

import { sql } from "drizzle-orm";
import {
  decryptGoogleDriveTokens,
  encryptGoogleDriveTokens,
} from "@/lib/integrations/google-drive/crypto";
import { adminDb, db } from "@/lib/db/queries";
import { normalizeScopes } from "@/lib/integrations/scopes";

/**
 * Shared integration layer for every provider (Gmail, Drive, Meta, TikTok,
 * n8n, banks, ...). Provider metadata lives in `integration_provider`, the
 * personal secrets in `personal_integration_connection` (AES-256-GCM, same
 * envelope as the Google Drive connection: v1.<nonce>.<tag>.<ciphertext>),
 * and every action is appended to `integration_audit`.
 */

export type ProviderStatus = "available" | "beta" | "coming_soon";

export type IntegrationProvider = {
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
};

export type WorkspaceIntegration = {
  providerId: string;
  displayName: string | null;
  accountEmail: string | null;
  scopes: string[];
  status: "connected" | "expired" | "error" | "revoked";
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  lastError: string | null;
};

export type IntegrationTokens = {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string | number | null;
  tokenType?: string;
  scope?: string;
  [key: string]: unknown;
};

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

/** Personal connections for one authenticated member, never workspace legacy rows. */
export async function listWorkspaceIntegrations(
  workspaceId: string,
  userId: string | null
): Promise<WorkspaceIntegration[]> {
  const rows = await listPersonalIntegrationConnections(connectorActor(workspaceId, userId));
  return rows.map((row) => ({
    providerId: row.providerId,
    displayName: row.displayName,
    accountEmail: row.accountEmail,
    scopes: row.scopes,
    status: row.status,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    lastError: row.lastError,
  })).filter((row) => !belongsToOtherProject(row));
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
  const actor = requireConnectorActor(input.workspaceId, input.userId);
  await savePersonalIntegrationConnection({
    actor,
    providerId: input.providerId,
    source: "token",
    encryptedTokens: encryptTokens(input.tokens),
    scopes: input.scopes,
    accountId: input.accountId,
    accountEmail: input.accountEmail,
    displayName: input.displayName,
    expiresAt: input.expiresAt ?? (input.tokens.expiresAt ? new Date(input.tokens.expiresAt) : null),
  });
  await appendAudit({
    workspaceId: input.workspaceId,
    providerId: input.providerId,
    action: "connected",
    userId: actor.userId,
  });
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
  const row = await getPersonalIntegrationConnection(connectorActor(workspaceId, userId), providerId);
  // The personal store already excludes revoked grants; an expired one needs a reconnect (#504).
  if (!row || row.status === "expired") return false;
  try {
    const tokens = decryptTokens(row.encryptedTokens);
    return typeof tokens.accessToken === "string" && tokens.accessToken.length > 0;
  } catch {
    return false;
  }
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
  userId: string | null,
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
export async function getIntegrationUsage(
  workspaceId: string,
  metric: string
) {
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
}) {
  await adminDb().execute(sql`
    insert into integration_audit (workspace_id, user_id, provider, action, detail)
    values (${input.workspaceId}, ${input.userId ?? null}, ${input.providerId},
            ${input.action}, ${JSON.stringify(input.detail ?? {})}::jsonb)
  `);
}
