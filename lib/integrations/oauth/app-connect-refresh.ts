import "server-only";

import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
} from "@/lib/integrations/db-phase";
import {
  APP_CONNECT,
  type AppConnectProviderId,
  getAppConnectClient,
  oauthTokenMetadata,
} from "@/lib/integrations/oauth/app-connect";
import { renewStoredGrant } from "@/lib/integrations/oauth/stored-grant-renewal";
import { guardedFetch } from "@/lib/studio/outbound-guard";

/**
 * The origin the connection was made on (zooka-ai.com or platform.zooka-ai.com), so a renewal
 * echoes the same redirect_uri the provider saw. Only an https origin is taken from the stored
 * value; anything else falls back to the configured app URL.
 */
function connectOrigin(stored: unknown): string {
  const fallback = process.env.NEXT_PUBLIC_APP_URL ?? "https://zooka-ai.com";
  try {
    const url = new URL(typeof stored === "string" ? stored : "");
    return url.protocol === "https:" ? url.origin : new URL(fallback).origin;
  } catch {
    try {
      return new URL(fallback).origin;
    } catch {
      return "https://zooka-ai.com";
    }
  }
}

/**
 * Renews a one-click connection whose access token is short-lived, with the refresh token
 * stored at connect time. Returns the new credential, or null when there is nothing to renew
 * (a pasted key, no refresh token, ZOOKA's app not configured, or the provider refused). The
 * caller then reports the connection as needing a reconnect; nothing retries in a loop.
 *
 * The token endpoint is fixed by the provider definition, so no stored value can point the
 * renewal at another host. The origin only feeds the redirect_uri some providers echo back.
 */
export function appConnectRenewer(provider: AppConnectProviderId) {
  return async function renew(
    workspaceId: string,
    runDb: IntegrationDbPhase = inCurrentIntegrationScope
  ): Promise<string | null> {
    const definition = APP_CONNECT[provider];
    const refreshRequest = definition.refreshRequest;
    if (!refreshRequest) {
      return null;
    }
    return renewStoredGrant({
      workspaceId,
      providerId: provider,
      runDb,
      exchange: async (refreshToken, stored) => {
        const client = getAppConnectClient(
          provider,
          connectOrigin(stored.oauthRedirectUri)
        );
        if (!client) {
          return null;
        }
        const request = refreshRequest({ client, refreshToken });
        const response = await guardedFetch(request.url, {
          ...request.init,
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
          return null;
        }
        const payload = (await response.json()) as Record<string, unknown>;
        const accessToken = definition.credentialFrom(payload, null);
        if (!accessToken) {
          return null;
        }
        const metadata = oauthTokenMetadata(payload);
        return {
          accessToken,
          refreshToken: metadata.refreshToken,
          expiresAt: metadata.expiresAt,
        };
      },
    });
  };
}
