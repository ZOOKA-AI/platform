import "server-only";

import {
  connectorActor,
  requireConnectorActor,
} from "@/lib/integrations/actor";
import {
  decryptGoogleDriveTokens,
  encryptGoogleDriveTokens,
} from "@/lib/integrations/google-drive/crypto";
import type { OAuthProviderId } from "@/lib/integrations/oauth/config";
import {
  getPersonalIntegrationConnection,
  replacePersonalIntegrationTokens,
  revokePersonalIntegrationConnection,
  savePersonalIntegrationConnection,
} from "@/lib/integrations/personal-store";

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  scope?: string;
}

export interface StoredOAuthTokenBundle {
  tokens: OAuthTokenBundle;
  encryptedTokens: string;
  tokenExpiresAt: Date | null;
  connectionId: string;
}

export interface OAuthConnectionSummary {
  provider: OAuthProviderId;
  accountName: string | null;
  avatarUrl: string | null;
  connectedAt: Date;
}

function getEncryptionKey(): string | null {
  return (
    process.env.TOKEN_ENCRYPTION_KEY ??
    process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY ??
    null
  );
}

/** Personal OAuth grants; legacy workspace OAuth rows are deliberately not read. */
export async function saveOAuthConnection(params: {
  organizationId: string;
  userId: string;
  provider: OAuthProviderId;
  tokens: OAuthTokenBundle;
  accountId: string | null;
  accountName: string | null;
  avatarUrl: string | null;
  scopes: string | null;
  tokenExpiresAt: Date | null;
}): Promise<boolean> {
  const key = getEncryptionKey();
  if (!key) {
    return false;
  }
  try {
    await savePersonalIntegrationConnection({
      actor: requireConnectorActor(params.organizationId, params.userId),
      providerId: params.provider,
      source: "oauth",
      encryptedTokens: encryptGoogleDriveTokens(
        JSON.stringify(params.tokens),
        key
      ),
      accountId: params.accountId,
      displayName: params.accountName,
      avatarUrl: params.avatarUrl,
      scopes: params.scopes,
      expiresAt: params.tokenExpiresAt,
    });
    return true;
  } catch {
    return false;
  }
}

export async function getOAuthConnection(
  organizationId: string,
  provider: OAuthProviderId,
  userId: string | null
): Promise<OAuthConnectionSummary | null> {
  try {
    const row = await getPersonalIntegrationConnection(
      connectorActor(organizationId, userId),
      provider
    );
    return row
      ? {
          provider,
          accountName: row.displayName,
          avatarUrl: row.avatarUrl,
          connectedAt: row.createdAt,
        }
      : null;
  } catch {
    return null;
  }
}

export async function getOAuthAccessToken(
  organizationId: string,
  provider: OAuthProviderId,
  userId: string | null
): Promise<string | null> {
  return (
    (await getStoredOAuthTokenBundle(organizationId, provider, userId))?.tokens
      .accessToken ?? null
  );
}

export async function getStoredOAuthTokenBundle(
  organizationId: string,
  provider: OAuthProviderId,
  userId: string | null
): Promise<StoredOAuthTokenBundle | null> {
  const key = getEncryptionKey();
  if (!key) {
    return null;
  }
  try {
    const row = await getPersonalIntegrationConnection(
      connectorActor(organizationId, userId),
      provider
    );
    if (!row) {
      return null;
    }
    const tokens = JSON.parse(
      decryptGoogleDriveTokens(row.encryptedTokens, key)
    ) as OAuthTokenBundle;
    return typeof tokens.accessToken === "string" && tokens.accessToken
      ? {
          tokens,
          encryptedTokens: row.encryptedTokens,
          tokenExpiresAt: row.expiresAt,
          connectionId: row.connectionId,
        }
      : null;
  } catch {
    return null;
  }
}

export async function updateOAuthTokensIfUnchanged(params: {
  organizationId: string;
  userId: string;
  provider: OAuthProviderId;
  previousEncryptedTokens: string;
  connectionId?: string;
  tokens: OAuthTokenBundle;
  tokenExpiresAt: Date;
}): Promise<boolean> {
  const key = getEncryptionKey();
  if (!key) {
    return false;
  }
  try {
    return await replacePersonalIntegrationTokens({
      actor: requireConnectorActor(params.organizationId, params.userId),
      providerId: params.provider,
      connectionId: params.connectionId,
      previousEncryptedTokens: params.previousEncryptedTokens,
      encryptedTokens: encryptGoogleDriveTokens(
        JSON.stringify(params.tokens),
        key
      ),
      scopes: params.tokens.scope,
      expiresAt: params.tokenExpiresAt,
    });
  } catch {
    return false;
  }
}

/** Strict own-row revocation: storage/read errors propagate to the caller. */
export async function deleteOAuthConnection(
  organizationId: string,
  provider: OAuthProviderId,
  userId: string
): Promise<boolean> {
  return revokePersonalIntegrationConnection(
    requireConnectorActor(organizationId, userId),
    provider
  );
}
