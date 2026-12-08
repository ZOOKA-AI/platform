import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import type { ConnectorActor } from "@/lib/integrations/actor";
import { normalizeScopes } from "@/lib/integrations/scopes";

export type PersonalConnectionSource = "token" | "oauth" | "n8n";
export type PersonalConnectionStatus =
  | "connected"
  | "expired"
  | "error"
  | "revoked";

export interface PersonalConnectionMetadata {
  providerId: string;
  connectionId: string;
  source: PersonalConnectionSource;
  accountId: string | null;
  accountEmail: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  scopes: string[];
  expiresAt: Date | null;
  status: PersonalConnectionStatus;
  lastUsedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
}

export interface PersonalIntegrationConnection
  extends PersonalConnectionMetadata {
  encryptedTokens: string;
}

/** The exact consent/token version used for a provider request. */
export type PersonalCredentialVersion = Pick<
  PersonalIntegrationConnection,
  "connectionId" | "encryptedTokens"
>;

const metadataColumns = sql`provider_id, connection_id, source, account_id,
  account_email, display_name, avatar_url, scopes, expires_at, status,
  last_used_at, last_error, created_at`;

function validActor(
  actor: ConnectorActor | null | undefined
): actor is ConnectorActor {
  return (
    typeof actor?.organizationId === "string" &&
    Boolean(actor.organizationId) &&
    typeof actor?.userId === "string" &&
    Boolean(actor.userId)
  );
}

function date(value: unknown): Date | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value : new Date(String(value));
}

function metadata(row: Record<string, unknown>): PersonalConnectionMetadata {
  return {
    providerId: String(row.provider_id),
    connectionId: String(row.connection_id),
    source: row.source as PersonalConnectionSource,
    accountId: typeof row.account_id === "string" ? row.account_id : null,
    accountEmail:
      typeof row.account_email === "string" ? row.account_email : null,
    displayName: typeof row.display_name === "string" ? row.display_name : null,
    avatarUrl: typeof row.avatar_url === "string" ? row.avatar_url : null,
    scopes: normalizeScopes(row.scopes),
    expiresAt: date(row.expires_at),
    status: row.status as PersonalConnectionStatus,
    lastUsedAt: date(row.last_used_at),
    lastError: typeof row.last_error === "string" ? row.last_error : null,
    createdAt: date(row.created_at) ?? new Date(0),
  };
}

/** Explicit predicates are required even when the tenant RLS rollout is off. */
export async function getPersonalIntegrationConnection(
  actor: ConnectorActor | null | undefined,
  providerId: string
): Promise<PersonalIntegrationConnection | null> {
  if (!validActor(actor)) {
    return null;
  }
  const rows = (await db.execute(sql`
    select ${metadataColumns}, encrypted_tokens
    from personal_integration_connection
    where organization_id = ${actor.organizationId}
      and user_id = ${actor.userId} and provider_id = ${providerId}
      and revoked_at is null and status <> 'revoked'
    limit 1
  `)) as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (
    !row ||
    typeof row.encrypted_tokens !== "string" ||
    !row.encrypted_tokens
  ) {
    return null;
  }
  return { ...metadata(row), encryptedTokens: row.encrypted_tokens };
}

/** Lists only metadata for this person; never decrypts or lists another member's account. */
export async function listPersonalIntegrationConnections(
  actor: ConnectorActor | null | undefined
): Promise<PersonalConnectionMetadata[]> {
  if (!validActor(actor)) {
    return [];
  }
  const rows = (await db.execute(sql`
    select ${metadataColumns}
    from personal_integration_connection
    where organization_id = ${actor.organizationId} and user_id = ${actor.userId}
      and revoked_at is null and status <> 'revoked'
    order by provider_id
  `)) as unknown as Record<string, unknown>[];
  return rows.map(metadata);
}

/** A fresh consent/connect creates a new identity for compare-and-swap refreshes. */
export async function savePersonalIntegrationConnection(input: {
  actor: ConnectorActor;
  providerId: string;
  source: PersonalConnectionSource;
  encryptedTokens: string;
  connectionId?: string;
  accountId?: string | null;
  accountEmail?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  scopes?: string[] | string | null;
  expiresAt?: Date | null;
}): Promise<void> {
  if (!validActor(input.actor)) {
    throw new Error("connector_actor_required");
  }
  await db.execute(sql`
    insert into personal_integration_connection
      (organization_id, user_id, provider_id, connection_id, source, encrypted_tokens,
       account_id, account_email, display_name, avatar_url, scopes, expires_at)
    values
      (${input.actor.organizationId}, ${input.actor.userId}, ${input.providerId},
       coalesce(${input.connectionId ?? null}::uuid, gen_random_uuid()), ${input.source}, ${input.encryptedTokens},
       ${input.accountId ?? null}, ${input.accountEmail ?? null}, ${input.displayName ?? null},
       ${input.avatarUrl ?? null}, ${JSON.stringify(normalizeScopes(input.scopes))}::jsonb,
       ${input.expiresAt ?? null})
    on conflict (organization_id, user_id, provider_id) do update set
      connection_id = excluded.connection_id,
      source = excluded.source,
      encrypted_tokens = excluded.encrypted_tokens,
      account_id = excluded.account_id,
      account_email = excluded.account_email,
      display_name = excluded.display_name,
      avatar_url = excluded.avatar_url,
      scopes = excluded.scopes,
      expires_at = excluded.expires_at,
      status = 'connected', revoked_at = null, last_error = null, updated_at = now()
  `);
}

/** A refresh cannot overwrite a reconnect, another actor, or resurrect a revoked grant. */
export async function replacePersonalIntegrationTokens(input: {
  actor: ConnectorActor;
  providerId: string;
  previousEncryptedTokens: string;
  connectionId?: string;
  encryptedTokens: string;
  expiresAt: Date | null;
  scopes?: string[] | string | null;
}): Promise<boolean> {
  if (!validActor(input.actor)) {
    throw new Error("connector_actor_required");
  }
  const rows = (await db.execute(sql`
    update personal_integration_connection
    set encrypted_tokens = ${input.encryptedTokens}, expires_at = ${input.expiresAt},
      scopes = coalesce(${input.scopes === undefined ? null : JSON.stringify(normalizeScopes(input.scopes))}::jsonb, scopes),
      last_error = null, status = 'connected', updated_at = now()
    where organization_id = ${input.actor.organizationId} and user_id = ${input.actor.userId}
      and provider_id = ${input.providerId}
      and encrypted_tokens = ${input.previousEncryptedTokens}
      and (${input.connectionId ?? null}::uuid is null or connection_id = ${input.connectionId ?? null}::uuid)
      and revoked_at is null and status <> 'revoked'
    returning connection_id
  `)) as unknown as Record<string, unknown>[];
  return rows.length === 1;
}

export async function touchPersonalIntegrationConnection(
  actor: ConnectorActor,
  providerId: string,
  version: PersonalCredentialVersion
) {
  if (!validActor(actor)) {
    throw new Error("connector_actor_required");
  }
  await db.execute(sql`
    update personal_integration_connection set last_used_at = now()
    where organization_id = ${actor.organizationId} and user_id = ${actor.userId}
      and provider_id = ${providerId} and revoked_at is null and status <> 'revoked'
      and connection_id = ${version.connectionId}::uuid and encrypted_tokens = ${version.encryptedTokens}
  `);
}

export async function markPersonalIntegrationError(
  actor: ConnectorActor,
  providerId: string,
  message: string,
  version: PersonalCredentialVersion
) {
  if (!validActor(actor)) {
    throw new Error("connector_actor_required");
  }
  await db.execute(sql`
    update personal_integration_connection
    set status = 'error', last_error = ${message.slice(0, 500)}, updated_at = now()
    where organization_id = ${actor.organizationId} and user_id = ${actor.userId}
      and provider_id = ${providerId} and revoked_at is null and status <> 'revoked'
      and connection_id = ${version.connectionId}::uuid and encrypted_tokens = ${version.encryptedTokens}
  `);
}

/** A storage failure must reject, never claim a connection was removed. */
export async function revokePersonalIntegrationConnection(
  actor: ConnectorActor,
  providerId: string,
  connectionId?: string,
  previousEncryptedTokens?: string
): Promise<boolean> {
  if (!validActor(actor)) {
    throw new Error("connector_actor_required");
  }
  await db.execute(sql`
    update personal_integration_connection
    set encrypted_tokens = '', status = 'revoked', revoked_at = now(), updated_at = now()
    where organization_id = ${actor.organizationId} and user_id = ${actor.userId}
      and provider_id = ${providerId}
      and (${connectionId ?? null}::uuid is null or connection_id = ${connectionId ?? null}::uuid)
      and (${previousEncryptedTokens ?? null}::text is null or encrypted_tokens = ${previousEncryptedTokens ?? null})
  `);
  return (await getPersonalIntegrationConnection(actor, providerId)) === null;
}
