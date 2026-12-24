import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import { isUuid, tenantScopeEnabled } from "@/lib/db/tenant";
import { runInTenantTransaction } from "@/lib/db/tenant-client";
import { runWithCommanderDb } from "@/lib/db/tenant-context";
import {
  decryptTokens,
  encryptTokens,
  type IntegrationTokens,
} from "@/lib/integrations/catalog";
import { runExclusive } from "@/lib/integrations/tiktok/single-flight";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { notionExpiryRequiresRefresh } from "./token-lifetime";

export const NOTION_TOKEN_ENDPOINT = "https://api.notion.com/v1/oauth/token";

function tokenText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function notionOAuthMetadata(
  payload: Record<string, unknown>,
  now = Date.now()
) {
  const refreshToken = tokenText(payload.refresh_token);
  const duration = payload.expires_in;
  const expiry =
    typeof duration === "number" && Number.isFinite(duration) && duration > 0
      ? new Date(now + duration * 1000)
      : null;
  return {
    refreshToken,
    // Notion does not promise a lifetime. Never manufacture an expiry for a grant.
    expiresAt:
      expiry && Number.isFinite(expiry.getTime()) ? expiry.toISOString() : null,
  };
}

type Rotation =
  | { kind: "rotated"; accessToken: string }
  | { kind: "reconnect" }
  | { kind: "unavailable" };

function eligible(tokens: IntegrationTokens) {
  return (
    tokens.connectedVia === "oauth" &&
    typeof tokens.refreshToken === "string" &&
    tokens.refreshToken.length > 0
  );
}

function expired(tokens: IntegrationTokens) {
  return notionExpiryRequiresRefresh(tokens.expiresAt);
}

interface NotionConnectionContext {
  workspaceId: string;
  userId?: string | null;
}

export function withNotionConnectionTransaction<T>(
  context: NotionConnectionContext,
  work: () => Promise<T>
): Promise<T> {
  if (!isUuid(context.userId)) {
    return Promise.reject(new NotionRefreshError("actor_required"));
  }
  // The token exchange is irreversible at the provider. Commit the new pair
  // before the enclosing request can fail while recording usage or audit.
  if (tenantScopeEnabled()) {
    return runInTenantTransaction(
      { organizationId: context.workspaceId, userId: context.userId },
      work,
      { independent: true }
    );
  }
  return runWithCommanderDb(null, () =>
    db.transaction((tx) => runWithCommanderDb(tx, work))
  );
}

async function rotate(
  context: NotionConnectionContext,
  previous: IntegrationTokens
): Promise<Rotation> {
  const clientId = process.env.NOTION_CLIENT_ID;
  const clientSecret = process.env.NOTION_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return { kind: "unavailable" };
  }

  try {
    return await withNotionConnectionTransaction(
      context,
      async (): Promise<Rotation> => {
        // Notion rotates the refresh token. Keep this person's grant row locked (#539) until
        // the new pair is persisted so a second server cannot spend the same token.
        // Bounded waits: a slow peer holding the lock cannot queue every Notion read
        // on this instance behind it (independent review of #504).
        await db.execute(sql`set local lock_timeout = '5s'`);
        await db.execute(sql`set local statement_timeout = '20s'`);
        const [row] = await db.execute<{ encrypted_tokens: string }>(sql`
        select encrypted_tokens from personal_integration_connection
        where organization_id = ${context.workspaceId} and user_id = ${context.userId}
          and provider_id = 'notion'
          and revoked_at is null and status <> 'revoked'
        for update
      `);
        if (!row) {
          return { kind: "reconnect" };
        }
        const current = decryptTokens(row.encrypted_tokens);
        if (current.notionRefreshRejected === true) {
          return { kind: "reconnect" };
        }
        const currentAccess = tokenText(current.accessToken);
        if (!currentAccess) {
          return { kind: "reconnect" };
        }
        if (
          !expired(current) &&
          (currentAccess !== previous.accessToken ||
            current.refreshToken !== previous.refreshToken)
        ) {
          return { kind: "rotated", accessToken: currentAccess };
        }
        if (!eligible(current)) {
          return { kind: "reconnect" };
        }

        const response = await guardedFetch(
          NOTION_TOKEN_ENDPOINT,
          {
            method: "POST",
            headers: {
              Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              grant_type: "refresh_token",
              refresh_token: current.refreshToken,
            }),
            signal: AbortSignal.timeout(8000),
            cache: "no-store",
          },
          { maxHops: 0 }
        );
        const payload = (await response.json().catch(() => null)) as Record<
          string,
          unknown
        > | null;
        const rejected =
          response.status === 400 && payload?.error === "invalid_grant";
        const accessToken = tokenText(payload?.access_token);
        const metadata = notionOAuthMetadata(payload ?? {});
        if (
          !rejected &&
          (!response.ok ||
            !accessToken ||
            !metadata.refreshToken ||
            payload?.error)
        ) {
          return { kind: "unavailable" };
        }

        const updated: IntegrationTokens = rejected
          ? { ...current, refreshToken: undefined, notionRefreshRejected: true }
          : { ...current, ...metadata, accessToken };
        const expiresAt = rejected ? null : metadata.expiresAt;
        const result = await db.execute<{ provider_id: string }>(sql`
        update personal_integration_connection
        set encrypted_tokens = ${encryptTokens(updated)}, expires_at = ${expiresAt},
            status = ${rejected ? "expired" : "connected"},
            last_error = ${rejected ? "notion_reconnect_required" : null}, updated_at = now()
        where organization_id = ${context.workspaceId} and user_id = ${context.userId}
          and provider_id = 'notion'
          and revoked_at is null and status <> 'revoked'
          and encrypted_tokens = ${row.encrypted_tokens}
        returning provider_id
      `);
        if (!result[0]) {
          return { kind: "unavailable" };
        }
        return accessToken && !rejected
          ? { kind: "rotated", accessToken }
          : { kind: "reconnect" };
      }
    );
  } catch {
    // Transport, storage and configuration failures don't revoke a grant.
    return { kind: "unavailable" };
  }
}

export class NotionRefreshError extends Error {
  readonly kind: "reconnect" | "unavailable" | "actor_required";
  readonly attemptedRead: boolean;
  constructor(
    kind: "reconnect" | "unavailable" | "actor_required",
    attemptedRead = false
  ) {
    super(
      kind === "reconnect"
        ? "Reconnect Notion to continue"
        : kind === "actor_required"
          ? "A signed-in workspace member must refresh this Notion connection"
          : "Notion token refresh is temporarily unavailable"
    );
    this.kind = kind;
    this.attemptedRead = attemptedRead;
  }
}

async function usableAccess(
  context: NotionConnectionContext,
  previous: IntegrationTokens,
  attemptedRead = false
) {
  if (!isUuid(context.userId)) {
    throw new NotionRefreshError("actor_required", attemptedRead);
  }
  const result = await runExclusive(
    `notion:${context.workspaceId}:${context.userId ?? "legacy"}`,
    () => rotate(context, previous)
  );
  if (result.kind !== "rotated") {
    throw new NotionRefreshError(result.kind, attemptedRead);
  }
  return result.accessToken;
}

export async function readWithNotionRefresh<T extends { status: number }>(
  context: NotionConnectionContext,
  tokens: IntegrationTokens,
  send: (accessToken?: string) => Promise<T>
): Promise<T> {
  if (tokens.connectedVia !== "oauth") {
    return send();
  }
  if (
    tokens.notionRefreshRejected === true ||
    (expired(tokens) && !eligible(tokens))
  ) {
    throw new NotionRefreshError("reconnect");
  }
  if (!eligible(tokens) || !tokens.accessToken) {
    return send();
  }

  if (expired(tokens)) {
    return send(await usableAccess(context, tokens));
  }

  const result = await send();
  // A 403 can mean a page is not shared. Only a 401 tests the refresh grant.
  if (result.status !== 401) {
    return result;
  }
  return send(await usableAccess(context, tokens, true));
}
