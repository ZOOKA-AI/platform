import "server-only";

import {
  connectorActor,
  requireConnectorActor,
} from "@/lib/integrations/actor";
import {
  decryptGoogleDriveTokens,
  encryptGoogleDriveTokens,
} from "@/lib/integrations/google-drive/crypto";
import {
  getPersonalIntegrationConnection,
  revokePersonalIntegrationConnection,
  savePersonalIntegrationConnection,
} from "@/lib/integrations/personal-store";

export interface N8nCredentials {
  baseUrl: string;
  apiKey: string;
}

function getEncryptionKey(): string | null {
  const key =
    process.env.TOKEN_ENCRYPTION_KEY ??
    process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY;
  return key ?? null;
}

/** Normalizes user input into a bare origin, e.g. "https://x.app.n8n.cloud". */
export function normalizeN8nBaseUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(
      trimmed.includes("://") ? trimmed : `https://${trimmed}`
    );
    if (url.protocol !== "https:") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export async function saveN8nCredentials(
  organizationId: string,
  credentials: N8nCredentials,
  userId: string
): Promise<boolean> {
  const key = getEncryptionKey();
  if (!key) {
    return false;
  }
  try {
    await savePersonalIntegrationConnection({
      actor: requireConnectorActor(organizationId, userId),
      providerId: "n8n",
      source: "n8n",
      encryptedTokens: encryptGoogleDriveTokens(
        JSON.stringify(credentials),
        key
      ),
      displayName: credentials.baseUrl,
    });
    return true;
  } catch {
    return false;
  }
}

export async function getN8nCredentials(
  organizationId: string,
  userId: string | null
): Promise<N8nCredentials | null> {
  const key = getEncryptionKey();
  if (!key) {
    return null;
  }
  try {
    const row = await getPersonalIntegrationConnection(
      connectorActor(organizationId, userId),
      "n8n"
    );
    if (!row || row.source !== "n8n") {
      return null;
    }
    const credentials = JSON.parse(
      decryptGoogleDriveTokens(row.encryptedTokens, key)
    ) as N8nCredentials;
    return typeof credentials.baseUrl === "string" &&
      typeof credentials.apiKey === "string"
      ? credentials
      : null;
  } catch {
    return null;
  }
}

export async function deleteN8nCredentials(
  organizationId: string,
  userId: string
): Promise<boolean> {
  const actor = requireConnectorActor(organizationId, userId);
  if (await revokePersonalIntegrationConnection(actor, "n8n")) {
    return true;
  }
  // Disconnect is idempotent for the member: a retry after the grant was already
  // revoked has nothing left to remove. A row that is still active after the
  // update is a real storage failure, not a retry.
  return (await getPersonalIntegrationConnection(actor, "n8n")) === null;
}

export async function isN8nConnected(
  organizationId: string,
  userId: string | null
): Promise<boolean> {
  return (await getN8nCredentials(organizationId, userId)) !== null;
}
