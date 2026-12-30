import "server-only";

import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";

import {
  getStoredOAuthTokenBundle,
  type OAuthTokenBundle,
  updateOAuthTokensIfUnchanged,
} from "@/lib/integrations/oauth/store";

/**
 * GitHub user tokens from a GitHub App expire after 8 hours and come with a refresh token.
 * The callback stored the refresh token but nothing used it: production 2026-11-29, the token
 * refreshed at 09:17 expired at 17:17 UTC and every GitHub read from 17:28 on answered 401
 * auth_expired until someone reconnected by hand. Same pattern as the X refresh
 * (lib/integrations/x/token-refresh.ts): refresh once, save only if no one else saved first,
 * otherwise re-read what the other request saved.
 */
interface GitHubTokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  token_type?: unknown;
  scope?: unknown;
  expires_in?: unknown;
  error?: unknown;
}

const SKEW_MS = 60_000;

export async function refreshGitHubTokenBundle(
  tokens: OAuthTokenBundle,
  config: { clientId: string; clientSecret: string },
  fetcher: typeof fetch = fetch
): Promise<{ tokens: OAuthTokenBundle; expiresAt: Date | null } | null> {
  if (!tokens.refreshToken) {
    return null;
  }
  try {
    const response = await fetcher(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          grant_type: "refresh_token",
          refresh_token: tokens.refreshToken,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!response.ok) {
      return null;
    }
    // GitHub answers 200 with an "error" field (bad_refresh_token, ...) when it refuses.
    const result = (await response.json()) as GitHubTokenResponse;
    if (
      typeof result.error === "string" ||
      typeof result.access_token !== "string" ||
      !result.access_token
    ) {
      return null;
    }
    const expiresIn =
      typeof result.expires_in === "number" &&
      Number.isFinite(result.expires_in) &&
      result.expires_in > 0
        ? result.expires_in
        : null;
    return {
      tokens: {
        accessToken: result.access_token,
        // GitHub rotates the refresh token: the old one is single-use.
        refreshToken:
          typeof result.refresh_token === "string"
            ? result.refresh_token
            : tokens.refreshToken,
        tokenType:
          typeof result.token_type === "string"
            ? result.token_type
            : tokens.tokenType,
        scope: typeof result.scope === "string" ? result.scope : tokens.scope,
      },
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    };
  } catch {
    return null;
  }
}

export function isCurrent(
  expiresAt: Date | null,
  now: number = Date.now()
): boolean {
  return !expiresAt || expiresAt.getTime() > now + SKEW_MS;
}

/**
 * The GitHub OAuth access token for a workspace, refreshed when it has expired.
 * Returns null when there is no OAuth row, or it is expired and cannot be refreshed.
 */
export async function getFreshGitHubOAuthToken(
  organizationId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<string | null> {
  const actor = integrationActor(runDb, organizationId);
  if (!actor) {
    return null;
  }
  const stored = await runDb(() =>
    getStoredOAuthTokenBundle(
      organizationId,
      "github",
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  ).catch(() => null);
  if (!stored?.tokens.accessToken) {
    return null;
  }
  if (isCurrent(stored.tokenExpiresAt)) {
    return stored.tokens.accessToken;
  }

  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return null;
  }

  const refreshed = await refreshGitHubTokenBundle(stored.tokens, {
    clientId,
    clientSecret,
  });
  if (!refreshed) {
    // A parallel request may have used the single-use refresh token first and saved the result.
    const again = await runDb(() =>
      getStoredOAuthTokenBundle(
        organizationId,
        "github",
        integrationActor(runDb, organizationId)?.userId ?? null
      )
    ).catch(() => null);
    return again?.tokens.accessToken && isCurrent(again.tokenExpiresAt)
      ? again.tokens.accessToken
      : null;
  }
  const saved = await runDb(() =>
    updateOAuthTokensIfUnchanged({
      organizationId,
      userId: actor.userId,
      connectionId: stored.connectionId,
      provider: "github",
      previousEncryptedTokens: stored.encryptedTokens,
      tokens: refreshed.tokens,
      // Non-expiring tokens (classic OAuth app) carry no expiry; keep the column meaningful.
      tokenExpiresAt:
        refreshed.expiresAt ?? new Date(Date.now() + 365 * 24 * 3600 * 1000),
    })
  ).catch(() => false);
  if (saved) {
    return refreshed.tokens.accessToken;
  }
  const current = await runDb(() =>
    getStoredOAuthTokenBundle(
      organizationId,
      "github",
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  ).catch(() => null);
  return current?.tokens.accessToken && isCurrent(current.tokenExpiresAt)
    ? current.tokens.accessToken
    : null;
}
