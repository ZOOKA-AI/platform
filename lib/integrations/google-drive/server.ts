import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  connectorActor,
  requireConnectorActor,
} from "@/lib/integrations/actor";
import { getIntegrationTokenBundle } from "@/lib/integrations/catalog";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";
import {
  decryptGoogleDriveTokens,
  encryptGoogleDriveTokens,
  isGoogleDriveEncryptionKeyValid,
} from "@/lib/integrations/google-drive/crypto";
import {
  type GoogleDriveTokens,
  googleProvidersForScopes,
  grantedGoogleScopes,
  isRevokedGoogleDriveGrant,
} from "@/lib/integrations/google-drive/token-response";
import {
  getPersonalIntegrationConnection,
  replacePersonalIntegrationTokens,
  revokePersonalIntegrationConnection,
  savePersonalIntegrationConnection,
} from "@/lib/integrations/personal-store";

export function getGoogleDriveOAuthConfig() {
  // Prefer the rotated credential names; fall back to the legacy ones so an
  // existing deployment keeps working while the old values are phased out.
  const GOOGLE_DRIVE_CLIENT_ID =
    process.env.GOOGLE_OAUTH_CLIENT_ID ?? process.env.GOOGLE_DRIVE_CLIENT_ID;
  const GOOGLE_DRIVE_CLIENT_SECRET =
    process.env.GOOGLE_OAUTH_CLIENT_SECRET ??
    process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI;
  const encryptionKey =
    process.env.TOKEN_ENCRYPTION_KEY ??
    process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY;
  const authSecret = process.env.AUTH_SECRET;

  if (
    !GOOGLE_DRIVE_CLIENT_ID ||
    !GOOGLE_DRIVE_CLIENT_SECRET ||
    !redirectUri ||
    !encryptionKey ||
    !authSecret ||
    !isGoogleDriveEncryptionKeyValid(encryptionKey)
  ) {
    return null;
  }

  try {
    const url = new URL(redirectUri);
    if (
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && url.hostname === "localhost")) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/api/integrations/google-drive/callback"
    ) {
      return null;
    }
  } catch {
    return null;
  }

  return {
    clientId: GOOGLE_DRIVE_CLIENT_ID,
    clientSecret: GOOGLE_DRIVE_CLIENT_SECRET,
    redirectUri,
    encryptionKey,
    authSecret,
  };
}

export function isGoogleDriveConfigured() {
  return getGoogleDriveOAuthConfig() !== null;
}

function encryptTokens(tokens: GoogleDriveTokens) {
  const config = getGoogleDriveOAuthConfig();
  if (!config) {
    throw new Error("Google Drive is not configured");
  }
  return encryptGoogleDriveTokens(JSON.stringify(tokens), config.encryptionKey);
}

function decryptTokens(encryptedTokens: string) {
  const config = getGoogleDriveOAuthConfig();
  if (!config) {
    throw new Error("Google Drive is not configured");
  }
  return z
    .object({
      accessToken: z.string().min(1),
      refreshToken: z.string().min(1),
      expiresAt: z.number().finite(),
      scope: z.string().min(1),
    })
    .parse(
      JSON.parse(
        decryptGoogleDriveTokens(encryptedTokens, config.encryptionKey)
      )
    );
}

async function getPersonalGoogleConnection(
  organizationId: string,
  userId: string | null
) {
  const row = await getPersonalIntegrationConnection(
    connectorActor(organizationId, userId),
    "google_drive"
  );
  return row?.source === "oauth" ? row : null;
}

export async function getGoogleAuthorizedProviders(
  organizationId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const connection = await runDb(() =>
    getPersonalGoogleConnection(
      organizationId,
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  );
  if (!connection) {
    return [];
  }
  try {
    return googleProvidersForScopes(
      decryptTokens(connection.encryptedTokens).scope
    );
  } catch {
    return [];
  }
}

/**
 * Granted Google providers plus whether the stored credential can actually
 * mint an access token right now. A connection whose refresh fails (revoked
 * consent, rotated OAuth client) must not be shown as "connected": the agent
 * tools would fail with "not granted" while the settings page claims success.
 */
export async function getGoogleConnectionHealth(
  organizationId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const accessToken = await getGoogleDriveAccessToken(organizationId, runDb);
  // Refresh may narrow or revoke the grant. Keep credential ownership separate
  // from read badges, so the user can also disconnect a send-only grant.
  const actor = integrationActor(runDb, organizationId);
  const connection =
    actor &&
    (await runDb(() =>
      getPersonalGoogleConnection(organizationId, actor.userId)
    ));
  if (!connection) {
    return { hasGrant: false, providers: [], usable: false };
  }
  try {
    const tokens = decryptTokens(connection.encryptedTokens);
    const providers = googleProvidersForScopes(tokens.scope);
    return {
      hasGrant: true,
      providers,
      usable:
        tokens.accessToken === accessToken && tokens.expiresAt > Date.now(),
    };
  } catch {
    return { hasGrant: true, providers: [], usable: false };
  }
}

export async function isGoogleDriveConnected(
  organizationId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  return (await getGoogleAuthorizedProviders(organizationId, runDb)).includes(
    "google_drive"
  );
}

export async function saveGoogleDriveTokens(
  organizationId: string,
  tokens: GoogleDriveTokens,
  userId: string
) {
  await savePersonalIntegrationConnection({
    actor: requireConnectorActor(organizationId, userId),
    providerId: "google_drive",
    source: "oauth",
    connectionId: randomUUID(),
    encryptedTokens: encryptTokens(tokens),
    scopes: tokens.scope,
    expiresAt: new Date(tokens.expiresAt),
  });
}

function saveRefreshedGoogleDriveTokens({
  organizationId,
  userId,
  connectionId,
  previousEncryptedTokens,
  tokens,
}: {
  organizationId: string;
  userId: string;
  connectionId: string;
  previousEncryptedTokens: string;
  tokens: GoogleDriveTokens;
}) {
  return replacePersonalIntegrationTokens({
    actor: requireConnectorActor(organizationId, userId),
    providerId: "google_drive",
    connectionId,
    previousEncryptedTokens,
    encryptedTokens: encryptTokens(tokens),
    scopes: tokens.scope,
    expiresAt: new Date(tokens.expiresAt),
  });
}

export async function getGoogleDriveAccessToken(
  organizationId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope,
  requiredScope?: string
) {
  const actor = integrationActor(runDb, organizationId);
  if (!actor) {
    return null;
  }
  const connection = await runDb(() =>
    getPersonalGoogleConnection(
      organizationId,
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  );
  if (!connection) {
    // Pasted Google credentials may be used only from this same person's
    // personal rows. An absent grant never falls back to a workspace account.
    return runDb(() =>
      integrationGoogleToken(organizationId, actor.userId, requiredScope)
    );
  }

  let tokens: GoogleDriveTokens;
  try {
    tokens = decryptTokens(connection.encryptedTokens);
  } catch {
    return null;
  }

  if (requiredScope && !tokens.scope.split(/\s+/).includes(requiredScope)) {
    return null;
  }
  if (tokens.expiresAt > Date.now() + 60_000) {
    return tokens.accessToken;
  }

  const config = getGoogleDriveOAuthConfig();
  if (!config) {
    return null;
  }

  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "refresh_token",
        refresh_token: tokens.refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json();
    if (!response.ok) {
      const errorCode =
        typeof result === "object" && result !== null && "error" in result
          ? result.error
          : undefined;
      console.error("Google token refresh rejected", {
        revoked: isRevokedGoogleDriveGrant(errorCode),
        status: response.status,
      });
      if (isRevokedGoogleDriveGrant(errorCode)) {
        await runDb(() =>
          revokePersonalIntegrationConnection(
            actor,
            "google_drive",
            connection.connectionId,
            connection.encryptedTokens
          )
        );
      }
      return null;
    }
    const refreshed = z
      .object({
        access_token: z.string().min(1),
        expires_in: z.number().positive(),
        scope: z.string().optional(),
        token_type: z
          .string()
          .regex(/^bearer$/i)
          .optional(),
        refresh_token: z.string().min(1).optional(),
      })
      .parse(result);
    const updatedTokens = {
      ...tokens,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token ?? tokens.refreshToken,
      expiresAt: Date.now() + refreshed.expires_in * 1000,
      scope: grantedGoogleScopes(
        refreshed.scope ?? tokens.scope,
        tokens.scope.split(/\s+/)
      ),
    };
    const saved = await runDb(() =>
      saveRefreshedGoogleDriveTokens({
        organizationId,
        userId: actor.userId,
        connectionId: connection.connectionId,
        previousEncryptedTokens: connection.encryptedTokens,
        tokens: updatedTokens,
      })
    );
    if (saved) {
      return !requiredScope ||
        updatedTokens.scope.split(/\s+/).includes(requiredScope)
        ? updatedTokens.accessToken
        : null;
    }

    const currentConnection = await runDb(() =>
      getPersonalGoogleConnection(
        organizationId,
        integrationActor(runDb, organizationId)?.userId ?? null
      )
    );
    if (!currentConnection) {
      return null;
    }
    const currentTokens = decryptTokens(currentConnection.encryptedTokens);
    return currentTokens.expiresAt > Date.now() + 60_000 &&
      (!requiredScope ||
        currentTokens.scope.split(/\s+/).includes(requiredScope))
      ? currentTokens.accessToken
      : null;
  } catch (error) {
    console.error("Google Drive token refresh failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }
}

export async function disconnectGoogleDrive(
  organizationId: string,
  userId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const actor = requireConnectorActor(organizationId, userId);
  if (
    runDb.actor &&
    (runDb.actor.organizationId !== actor.organizationId ||
      runDb.actor.userId !== actor.userId)
  ) {
    throw new Error("connector_actor_mismatch");
  }
  const connection = await runDb(() =>
    getPersonalIntegrationConnection(actor, "google_drive")
  );
  if (!connection) {
    return { revoked: false, disconnected: true };
  }
  let revoked = false;
  try {
    const { refreshToken } = decryptTokens(connection.encryptedTokens);
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(10_000),
    });
    revoked = response.ok;
  } catch (error) {
    console.error("Google Drive token revocation failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
  const disconnected = await runDb(() =>
    revokePersonalIntegrationConnection(
      actor,
      "google_drive",
      connection.connectionId
    )
  );
  return { revoked, disconnected };
}

async function integrationGoogleToken(
  organizationId: string,
  userId: string,
  requiredScope?: string
): Promise<string | null> {
  for (const provider of ["google_drive", "gmail", "google_calendar"]) {
    const stored = await getIntegrationTokenBundle(
      organizationId,
      provider,
      userId
    ).catch(() => null);
    if (requiredScope && !stored?.scopes.includes(requiredScope)) {
      continue;
    }
    if (
      typeof stored?.tokens.accessToken === "string" &&
      stored.tokens.accessToken
    ) {
      return stored.tokens.accessToken;
    }
  }
  return null;
}
