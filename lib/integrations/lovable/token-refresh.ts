import "server-only";

import {
  getIntegrationTokens,
  saveIntegrationConnection,
} from "@/lib/integrations/catalog";
import {
  inCurrentIntegrationScope,
  type IntegrationDbPhase,
} from "@/lib/integrations/db-phase";
import { guardedFetch } from "@/lib/studio/outbound-guard";

export const LOVABLE_TOKEN_ENDPOINT = "https://lovable.dev/oauth/token";
/** Read-only grant: sign-in identity, refresh, and reading workspaces and their projects. */
export const LOVABLE_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline",
  "workspaces:read",
  "projects:read",
];

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** Refresh token and expiry from a token response; never invents an expiry. */
export function lovableTokenMetadata(
  payload: Record<string, unknown>,
  now = Date.now()
) {
  const seconds = payload.expires_in;
  const expiry =
    typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
      ? new Date(now + seconds * 1000)
      : null;
  return {
    refreshToken: text(payload.refresh_token),
    expiresAt: expiry ? expiry.toISOString() : null,
  };
}

/**
 * Renews a Lovable OAuth access token with the stored refresh token. Returns the new access
 * token, or null when there is nothing to renew (a pasted API key, no refresh token, ZOOKA's
 * Lovable app not configured, or Lovable refused). The caller then reports the connection as
 * needing a reconnect; nothing is retried in a loop.
 */
export async function renewLovableAccessToken(
  workspaceId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<string | null> {
  const clientId = process.env.LOVABLE_CLIENT_ID;
  const clientSecret = process.env.LOVABLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const tokens = await runDb(() =>
    getIntegrationTokens(workspaceId, "lovable")
  );
  const refreshToken = text(tokens?.refreshToken);
  if (!tokens || tokens.connectedVia !== "oauth" || !refreshToken) return null;
  try {
    const response = await guardedFetch(LOVABLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }).toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as Record<string, unknown>;
    const accessToken = text(payload.access_token);
    if (!accessToken) return null;
    const metadata = lovableTokenMetadata(payload);
    const { accessToken: _old, ...kept } = tokens;
    await runDb(() =>
      saveIntegrationConnection({
        workspaceId,
        providerId: "lovable",
        tokens: {
          ...kept,
          accessToken,
          tokenType: "bearer",
          connectedVia: "oauth",
          refreshToken: metadata.refreshToken ?? refreshToken,
          expiresAt: metadata.expiresAt,
        },
        scopes: LOVABLE_SCOPES,
        displayName: null,
        expiresAt: metadata.expiresAt ? new Date(metadata.expiresAt) : null,
      })
    );
    return accessToken;
  } catch {
    return null;
  }
}
