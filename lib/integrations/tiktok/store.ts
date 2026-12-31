import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import { tiktokConnection, tiktokUpload } from "@/lib/db/schema";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
} from "@/lib/integrations/db-phase";
import {
  decryptGoogleDriveTokens,
  encryptGoogleDriveTokens,
} from "@/lib/integrations/google-drive/crypto";
import {
  refreshAccessToken,
  type TiktokAccount,
  type TiktokTokens,
} from "@/lib/integrations/tiktok/api";
import { runExclusive } from "@/lib/integrations/tiktok/single-flight";

/**
 * Persistence for the per-creator TikTok authorization.
 *
 * The cipher is the one already vetted in this repository and used by
 * lib/integrations/oauth/store.ts for every provider; only the key name is
 * shared, so no second crypto implementation is introduced here. Ciphertext is
 * the only thing that reaches the database.
 */

function encryptionKey(): string | null {
  return process.env.TOKEN_ENCRYPTION_KEY?.trim() || null;
}

export function isTiktokStorageKeyPresent(): boolean {
  return encryptionKey() !== null;
}

export interface TiktokConnectionView {
  connected: boolean;
  openId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  scopes: string[];
  accessExpiresAt: Date | null;
  refreshExpiresAt: Date | null;
  updatedAt: Date | null;
}

const EMPTY_VIEW: TiktokConnectionView = {
  connected: false,
  openId: null,
  displayName: null,
  avatarUrl: null,
  scopes: [],
  accessExpiresAt: null,
  refreshExpiresAt: null,
  updatedAt: null,
};

export async function saveTiktokConnection(params: {
  organizationId: string;
  userId: string;
  tokens: TiktokTokens;
  account: TiktokAccount;
}): Promise<boolean> {
  const key = encryptionKey();
  if (!key) {
    return false;
  }
  let encrypted: string;
  try {
    encrypted = encryptGoogleDriveTokens(
      JSON.stringify({
        accessToken: params.tokens.accessToken,
        refreshToken: params.tokens.refreshToken,
      }),
      key
    );
  } catch {
    return false;
  }
  try {
    await db
      .insert(tiktokConnection)
      .values({
        organizationId: params.organizationId,
        userId: params.userId,
        openId: params.account.openId,
        displayName: params.account.displayName,
        avatarUrl: params.account.avatarUrl,
        scopes: params.tokens.scope || null,
        encryptedTokens: encrypted,
        accessExpiresAt: params.tokens.accessExpiresAt,
        refreshExpiresAt: params.tokens.refreshExpiresAt,
      })
      .onConflictDoUpdate({
        target: [tiktokConnection.organizationId, tiktokConnection.userId],
        set: {
          openId: params.account.openId,
          displayName: params.account.displayName,
          avatarUrl: params.account.avatarUrl,
          scopes: params.tokens.scope || null,
          encryptedTokens: encrypted,
          accessExpiresAt: params.tokens.accessExpiresAt,
          refreshExpiresAt: params.tokens.refreshExpiresAt,
          updatedAt: new Date(),
        },
      });
    return true;
  } catch {
    // Missing table or unreachable database: a storage failure, not a crash.
    return false;
  }
}

export async function getTiktokConnectionView(
  organizationId: string,
  userId: string
): Promise<TiktokConnectionView> {
  try {
    const [row] = await db
      .select({
        openId: tiktokConnection.openId,
        displayName: tiktokConnection.displayName,
        avatarUrl: tiktokConnection.avatarUrl,
        scopes: tiktokConnection.scopes,
        accessExpiresAt: tiktokConnection.accessExpiresAt,
        refreshExpiresAt: tiktokConnection.refreshExpiresAt,
        updatedAt: tiktokConnection.updatedAt,
      })
      .from(tiktokConnection)
      .where(
        and(
          eq(tiktokConnection.organizationId, organizationId),
          eq(tiktokConnection.userId, userId)
        )
      )
      .limit(1);
    if (!row) {
      return EMPTY_VIEW;
    }
    return {
      connected: true,
      openId: row.openId,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      scopes: row.scopes ? row.scopes.split(/[\s,]+/).filter(Boolean) : [],
      accessExpiresAt: row.accessExpiresAt,
      refreshExpiresAt: row.refreshExpiresAt,
      updatedAt: row.updatedAt,
    };
  } catch {
    return EMPTY_VIEW;
  }
}

export interface TiktokAccess {
  accessToken: string;
  openId: string;
  refreshed: boolean;
}

/** A publish status belongs to the exact creator who initiated this upload. */
export async function hasTiktokUpload(
  organizationId: string,
  userId: string,
  publishId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: tiktokUpload.id })
    .from(tiktokUpload)
    .where(
      and(
        eq(tiktokUpload.organizationId, organizationId),
        eq(tiktokUpload.userId, userId),
        eq(tiktokUpload.publishId, publishId)
      )
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Returns a usable access token for this exact user, refreshing and persisting
 * when the stored one is about to expire. Refusing (null) is the correct answer
 * when there is no connection: the caller must not fall back to another user's
 * token.
 */
export async function getTiktokAccess(
  organizationId: string,
  userId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<TiktokAccess | null> {
  const key = encryptionKey();
  if (
    !key ||
    !organizationId ||
    !userId ||
    (runDb.actor &&
      (runDb.actor.organizationId !== organizationId ||
        runDb.actor.userId !== userId))
  ) {
    return null;
  }
  const read = () =>
    runDb(async () => {
      const [row] = await db
        .select({
          openId: tiktokConnection.openId,
          encryptedTokens: tiktokConnection.encryptedTokens,
          accessExpiresAt: tiktokConnection.accessExpiresAt,
          refreshExpiresAt: tiktokConnection.refreshExpiresAt,
        })
        .from(tiktokConnection)
        .where(
          and(
            eq(tiktokConnection.organizationId, organizationId),
            eq(tiktokConnection.userId, userId)
          )
        )
        .limit(1);
      if (!row) {
        return null;
      }
      try {
        const tokens = JSON.parse(
          decryptGoogleDriveTokens(row.encryptedTokens, key)
        ) as {
          accessToken?: string;
          refreshToken?: string;
        };
        if (!tokens.accessToken || !tokens.refreshToken) {
          return null;
        }
        return {
          ...row,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        };
      } catch {
        return null;
      }
    }).catch(() => null);
  const usable = (expiresAt: Date | null) =>
    (expiresAt?.getTime() ?? 0) - Date.now() >= 60_000;

  // Share the complete read/refresh/commit phase. A stale refresh must never
  // recreate a deleted connection or replace a newly consented account.
  return runExclusive(
    `tiktok-refresh:${organizationId}:${userId}`,
    async () => {
      const current = await read();
      if (!current) {
        return null;
      }
      if (usable(current.accessExpiresAt)) {
        return {
          accessToken: current.accessToken,
          openId: current.openId,
          refreshed: false,
        };
      }
      const refreshed = await refreshAccessToken(current.refreshToken);
      if (!refreshed.ok || refreshed.value.openId !== current.openId) {
        return null;
      }
      const encryptedTokens = encryptGoogleDriveTokens(
        JSON.stringify({
          accessToken: refreshed.value.accessToken,
          refreshToken: refreshed.value.refreshToken,
        }),
        key
      );
      const saved = await runDb(() =>
        db
          .update(tiktokConnection)
          .set({
            encryptedTokens,
            scopes: refreshed.value.scope || null,
            accessExpiresAt: refreshed.value.accessExpiresAt,
            refreshExpiresAt: refreshed.value.refreshExpiresAt,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(tiktokConnection.organizationId, organizationId),
              eq(tiktokConnection.userId, userId),
              eq(tiktokConnection.openId, current.openId),
              eq(tiktokConnection.encryptedTokens, current.encryptedTokens)
            )
          )
          .returning({ userId: tiktokConnection.userId })
      ).catch(() => []);
      if (saved.length !== 1) {
        return null;
      }
      return {
        accessToken: refreshed.value.accessToken,
        openId: current.openId,
        refreshed: true,
      };
    }
  );
}

export async function deleteTiktokConnection(
  organizationId: string,
  userId: string
): Promise<boolean> {
  try {
    await db
      .delete(tiktokConnection)
      .where(
        and(
          eq(tiktokConnection.organizationId, organizationId),
          eq(tiktokConnection.userId, userId)
        )
      );
    const [remaining] = await db
      .select({ userId: tiktokConnection.userId })
      .from(tiktokConnection)
      .where(
        and(
          eq(tiktokConnection.organizationId, organizationId),
          eq(tiktokConnection.userId, userId)
        )
      )
      .limit(1);
    return !remaining;
  } catch {
    return false;
  }
}

export interface TiktokUploadView {
  publishId: string;
  fileName: string;
  fileSize: number;
  status: string;
  failReason: string | null;
  uploadedBytes: number | null;
  createdAt: Date;
}

export async function recordUpload(params: {
  organizationId: string;
  userId: string;
  publishId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  status: string;
}): Promise<boolean> {
  try {
    await db
      .insert(tiktokUpload)
      .values({
        organizationId: params.organizationId,
        userId: params.userId,
        publishId: params.publishId,
        fileName: params.fileName,
        fileSize: params.fileSize,
        mimeType: params.mimeType,
        status: params.status,
      })
      .onConflictDoNothing({ target: tiktokUpload.publishId });
    return true;
  } catch {
    return false;
  }
}

export async function updateUploadStatus(params: {
  organizationId: string;
  userId: string;
  publishId: string;
  status: string;
  failReason: string | null;
  uploadedBytes: number | null;
}): Promise<boolean> {
  try {
    await db
      .update(tiktokUpload)
      .set({
        status: params.status,
        failReason: params.failReason,
        uploadedBytes: params.uploadedBytes,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tiktokUpload.organizationId, params.organizationId),
          eq(tiktokUpload.userId, params.userId),
          eq(tiktokUpload.publishId, params.publishId)
        )
      );
    return true;
  } catch {
    return false;
  }
}

export async function listUploads(
  organizationId: string,
  userId: string,
  limit = 10
): Promise<TiktokUploadView[]> {
  try {
    const rows = await db
      .select({
        publishId: tiktokUpload.publishId,
        fileName: tiktokUpload.fileName,
        fileSize: tiktokUpload.fileSize,
        status: tiktokUpload.status,
        failReason: tiktokUpload.failReason,
        uploadedBytes: tiktokUpload.uploadedBytes,
        createdAt: tiktokUpload.createdAt,
      })
      .from(tiktokUpload)
      .where(
        and(
          eq(tiktokUpload.organizationId, organizationId),
          eq(tiktokUpload.userId, userId)
        )
      )
      .orderBy(desc(tiktokUpload.createdAt))
      .limit(limit);
    return rows;
  } catch {
    return [];
  }
}
