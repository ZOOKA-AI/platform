import "server-only";

import {
  getIntegrationTokenBundle,
  type IntegrationTokens,
  readActiveTokenSnapshot,
  replaceTokensIfUnchanged,
  updateIntegrationTokensIfUnchanged,
} from "@/lib/integrations/catalog";
import type { IntegrationDbPhase } from "@/lib/integrations/db-phase";
import { runExclusive } from "@/lib/integrations/tiktok/single-flight";

export interface RenewedGrant {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string | null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/**
 * Renews a one-click connection with its stored refresh token, safely.
 *
 * 1. One renewal per provider and workspace at a time in this process, so a burst of reads
 *    spends a rotating refresh token once.
 * 2. The row is read in a database phase, the provider is asked outside it, and the result is
 *    written back only if the row still holds the exact credential that was read (see
 *    replaceTokensIfUnchanged). A disconnect, a new connection, or another server's renewal
 *    made in between wins, and this renewal's result is dropped.
 * 3. A credential that was not stored is never returned, so the caller never retries with it.
 *
 * Across servers this is optimistic, not a lock: two servers can both ask the provider, only
 * one write lands, and the other read reports the connection as needing attention once.
 */
export function renewStoredGrant(input: {
  workspaceId: string;
  providerId: string;
  runDb: IntegrationDbPhase;
  exchange: (
    refreshToken: string,
    stored: IntegrationTokens
  ) => Promise<RenewedGrant | null>;
}): Promise<string | null> {
  const { workspaceId, providerId, runDb } = input;
  // Personal connections (#539) are renewed against the owner's own grant, keyed by
  // the server-resolved actor bound to this DB phase. A plain phase keeps the legacy
  // workspace renewal contract used by the one-tap callers and their tests.
  const actor =
    runDb.actor?.organizationId === workspaceId ? runDb.actor : null;
  return runExclusive(
    `oauth-renew:${providerId}:${workspaceId}:${actor?.userId ?? "workspace"}`,
    async () => {
      const snapshot = actor
        ? await runDb(async () => {
            const bundle = await getIntegrationTokenBundle(
              workspaceId,
              providerId,
              actor.userId,
              { recordUse: false }
            );
            return bundle
              ? {
                  encrypted: bundle.encryptedTokens,
                  tokens: bundle.tokens,
                  connectionId: bundle.connectionId,
                }
              : null;
          })
        : await runDb(async () => {
            const legacy = await readActiveTokenSnapshot(
              workspaceId,
              providerId
            );
            return legacy
              ? { ...legacy, connectionId: null as string | null }
              : null;
          });
      if (!snapshot) {
        return null;
      }
      const refreshToken = text(snapshot.tokens.refreshToken);
      if (snapshot.tokens.connectedVia !== "oauth" || !refreshToken) {
        return null;
      }

      let renewed: RenewedGrant | null = null;
      try {
        renewed = await input.exchange(refreshToken, snapshot.tokens);
      } catch {
        renewed = null;
      }
      const accessToken = text(renewed?.accessToken);
      if (!renewed || !accessToken) {
        return null;
      }
      const expiresAt = renewed.expiresAt;

      const { accessToken: _old, ...kept } = snapshot.tokens;
      const tokens: IntegrationTokens = {
        ...kept,
        accessToken,
        tokenType: "bearer",
        connectedVia: "oauth",
        refreshToken: text(renewed.refreshToken) ?? refreshToken,
        expiresAt,
      };
      const stored = await runDb(() =>
        actor
          ? updateIntegrationTokensIfUnchanged({
              workspaceId,
              userId: actor.userId,
              providerId,
              connectionId: snapshot.connectionId as string,
              previousEncryptedTokens: snapshot.encrypted,
              tokens,
              expiresAt: expiresAt ? new Date(expiresAt) : null,
            })
          : replaceTokensIfUnchanged({
              workspaceId,
              providerId,
              previousEncrypted: snapshot.encrypted,
              tokens,
              expiresAt: expiresAt ? new Date(expiresAt) : null,
            })
      );
      return stored ? accessToken : null;
    }
  );
}
