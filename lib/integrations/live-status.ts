import "server-only";

import { httpStatusFromText } from "@/lib/agent/connector-status";
import {
  hasIntegrationAccessToken,
  listWorkspaceIntegrations,
} from "@/lib/integrations/catalog";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";
import { getGoogleConnectionHealth } from "@/lib/integrations/google-drive/server";
import { isN8nConnected } from "@/lib/integrations/n8n/store";
import {
  isOAuthProviderId,
  OAUTH_PROVIDERS,
} from "@/lib/integrations/oauth/config";
import { getOAuthConnection } from "@/lib/integrations/oauth/store";
import {
  getTiktokAccess,
  getTiktokConnectionView,
} from "@/lib/integrations/tiktok/store";

const GOOGLE_PROVIDERS = ["google_drive", "gmail", "google_calendar"];

export interface LiveIntegrationStatus {
  /** Providers whose stored credential is present and usable right now. */
  connected: Set<string>;
  hasGoogleGrant: boolean;
  /** Providers that were connected once but must be re-authorised. */
  needsReconnect: Set<string>;
  /** A format error has a different remedy from an expired grant. */
  invalidCredentials: Set<string>;
}

/**
 * Single source of truth for "is this integration connected?".
 *
 * Every surface (settings page, studio cards, status API) must agree, and a
 * badge may only read "connected" when the credential actually works:
 * - Google: the granted scopes AND a successful token refresh.
 * - GitHub / Vercel: the OAuth connection the agent tools read, not a legacy
 *   catalog row that can drift out of sync.
 * - Others (Stripe, Supabase, n8n): the encrypted workspace credential.
 *
 * Read-only and failure tolerant: a degraded read hides a badge, it never
 * breaks the page or reports a false "connected".
 */
export async function getLiveIntegrationStatus(
  organizationId: string,
  options: { googleConfigured?: boolean; runDb?: IntegrationDbPhase } = {}
): Promise<LiveIntegrationStatus> {
  const runDb = options.runDb ?? inCurrentIntegrationScope;
  const connected = new Set<string>();
  const needsReconnect = new Set<string>();
  const invalidCredentials = new Set<string>();
  const actor = integrationActor(runDb, organizationId);
  let hasGoogleGrant = false;
  if (!actor) {
    return { connected, needsReconnect, invalidCredentials, hasGoogleGrant };
  }

  const tiktok = await runDb(() =>
    getTiktokConnectionView(organizationId, actor.userId)
  );
  if (tiktok.connected) {
    const access = await getTiktokAccess(
      organizationId,
      actor.userId,
      runDb
    ).catch(() => null);
    (access ? connected : needsReconnect).add("tiktok");
  }

  if (
    await runDb(() => isN8nConnected(organizationId, actor.userId)).catch(
      () => false
    )
  ) {
    connected.add("n8n");
  }

  if (options.googleConfigured !== false) {
    try {
      const google = await getGoogleConnectionHealth(organizationId, runDb);
      hasGoogleGrant = google.hasGrant;
      for (const provider of google.providers) {
        (google.usable ? connected : needsReconnect).add(provider);
      }
    } catch {
      // Unknown state: show neither badge rather than a wrong one.
    }
  }

  let stored: Awaited<ReturnType<typeof listWorkspaceIntegrations>> = [];
  try {
    stored = await runDb(() =>
      listWorkspaceIntegrations(
        organizationId,
        integrationActor(runDb, organizationId)?.userId ?? null
      )
    );
  } catch {
    stored = [];
  }

  await runDb(async () => {
    await Promise.all(
      stored.map(async (item) => {
        if (GOOGLE_PROVIDERS.includes(item.providerId)) {
          return;
        }
        if (item.providerId === "n8n") {
          if (!connected.has("n8n")) {
            needsReconnect.add("n8n");
          }
          return;
        }
        if (item.providerId === "tiktok" && tiktok.connected) {
          return;
        }
        if (isOAuthProviderId(item.providerId)) {
          // The catalog row alone is not proof: confirm the live OAuth record.
          const connection = await getOAuthConnection(
            organizationId,
            item.providerId,
            actor.userId
          );
          if (connection) {
            connected.add(item.providerId);
            return;
          }
          if (item.status !== "connected") {
            return;
          }
          // Same rule as the "Test now" probe: without an OAuth row, a token
          // stored on the workspace connection (pasted token, e.g. LinkedIn or
          // Vercel) is the credential the card uses. A passing test must not sit
          // next to a "reconnect needed" badge.
          const hasWorkspaceToken = await hasIntegrationAccessToken(
            organizationId,
            item.providerId,
            actor.userId
          ).catch(() => false);
          (hasWorkspaceToken ? connected : needsReconnect).add(item.providerId);
          return;
        }
        if (
          item.status === "error" &&
          item.lastError === "invalid_credentials"
        ) {
          invalidCredentials.add(item.providerId);
          needsReconnect.add(item.providerId);
        } else if (item.status === "connected") {
          connected.add(item.providerId);
        } else if (
          item.status === "expired" ||
          item.status === "revoked" ||
          (item.status === "error" &&
            item.providerId === "whatsapp" &&
            httpStatusFromText(item.lastError) === 401)
        ) {
          needsReconnect.add(item.providerId);
        }
      })
    );

    // The OAuth callback can store a grant without creating a catalog row.
    for (const { id: provider } of Object.values(OAUTH_PROVIDERS)) {
      if (connected.has(provider) || needsReconnect.has(provider)) {
        continue;
      }
      if (await getOAuthConnection(organizationId, provider, actor.userId)) {
        connected.add(provider);
      }
    }
  });

  return { connected, needsReconnect, invalidCredentials, hasGoogleGrant };
}
