import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrationDbPhase } from "@/lib/integrations/db-phase";
import { encryptGoogleDriveTokens } from "@/lib/integrations/google-drive/crypto";

const m = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  updateWhere: vi.fn(),
  saved: true,
  values: vi.fn(),
  where: vi.fn(),
  refresh: vi.fn(),
  account: vi.fn(),
  row: null as null | {
    openId: string;
    encryptedTokens: string;
    accessExpiresAt: Date;
    refreshExpiresAt: Date;
  },
  active: false,
  commits: 0,
  failCommit: false,
  waitForCommit: undefined as Promise<void> | undefined,
  events: [] as string[],
}));
vi.mock("@/lib/db/queries", () => ({
  db: { select: m.select, insert: m.insert, update: m.update },
}));
vi.mock("@/lib/integrations/tiktok/api", () => ({
  refreshAccessToken: m.refresh,
  fetchAccount: m.account,
}));

import { getTiktokAccess } from "@/lib/integrations/tiktok/store";

const organizationId = "workspace-a",
  userId = "creator-a";
const key = Buffer.alloc(32, 1).toString("base64");
const phase: IntegrationDbPhase = async (work) => {
  verifyPhase(false);
  m.active = true;
  try {
    const result = await work();
    if (m.commits === 1) {
      if (m.waitForCommit) {
        await m.waitForCommit;
      }
      if (m.failCommit) {
        throw new Error("synthetic commit failure");
      }
    }
    m.commits++;
    m.events.push(`commit-${m.commits}`);
    return result;
  } finally {
    m.active = false;
  }
};

function verifyPhase(expected: boolean) {
  if (m.active !== expected) {
    throw new Error(`DB phase state ${m.active}; expected ${expected}`);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
  m.active = false;
  m.commits = 0;
  m.failCommit = false;
  m.waitForCommit = undefined;
  m.events = [];
  m.saved = true;
  m.row = {
    openId: "synthetic-open-id",
    encryptedTokens: encryptGoogleDriveTokens(
      JSON.stringify({
        accessToken: "synthetic-expired-access",
        refreshToken: "synthetic-refresh-value",
      }),
      key
    ),
    accessExpiresAt: new Date(0),
    refreshExpiresAt: new Date(Date.now() + 60_000),
  };
  m.where.mockImplementation(() => ({
    limit: async () => {
      verifyPhase(true);
      m.events.push("read");
      return m.row ? [m.row] : [];
    },
  }));
  m.select.mockReturnValue({ from: () => ({ where: m.where }) });
  m.updateWhere.mockImplementation(() => ({
    returning: async () => {
      verifyPhase(true);
      m.events.push("persist");
      return m.saved ? [{ userId }] : [];
    },
  }));
  m.values.mockReturnValue({ where: m.updateWhere });
  m.update.mockReturnValue({ set: m.values });
  m.refresh.mockImplementation(async () => {
    verifyPhase(false);
    if (m.commits !== 1) {
      throw new Error("Provider called before read commit");
    }
    m.events.push("refresh");
    return {
      ok: true,
      value: {
        accessToken: "synthetic-renewed-access",
        refreshToken: "synthetic-renewed-refresh",
        openId: "synthetic-open-id",
        accessExpiresAt: new Date(Date.now() + 600_000),
        refreshExpiresAt: new Date(Date.now() + 3_600_000),
        scope: "video.upload",
      },
    };
  });
  m.account.mockImplementation(async () => {
    verifyPhase(false);
    m.events.push("account");
    return {
      ok: true,
      value: {
        openId: "synthetic-open-id",
        unionId: null,
        displayName: "Synthetic creator",
        avatarUrl: null,
      },
    };
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("TikTok access uses short caller-owned DB phases", () => {
  it("commits the credential read and renewal persistence around provider work", async () => {
    const result = await getTiktokAccess(organizationId, userId, phase);
    expect(result).toMatchObject({
      accessToken: "synthetic-renewed-access",
      refreshed: true,
    });
    expect(m.events).toEqual([
      "read",
      "commit-1",
      "refresh",
      "persist",
      "commit-2",
    ]);
    const query = new PgDialect().sqlToQuery(m.where.mock.calls[0][0]);
    expect(query.params).toEqual([organizationId, userId]);
    expect(
      new PgDialect().sqlToQuery(m.updateWhere.mock.calls[0][0]).params
    ).toEqual([
      organizationId,
      userId,
      "synthetic-open-id",
      m.row?.encryptedTokens,
    ]);
  });

  it("does not return the renewed token until persistence actually commits", async () => {
    let release!: () => void;
    m.waitForCommit = new Promise<void>((resolve) => {
      release = resolve;
    });
    let returned = false;
    const result = getTiktokAccess(organizationId, userId, phase).then(
      (value) => {
        returned = true;
        return value;
      }
    );
    await vi.waitFor(() => expect(m.events).toContain("persist"));
    expect(returned).toBe(false);
    release();
    await expect(result).resolves.toMatchObject({ refreshed: true });
  });

  it("refuses a renewed token when its persistence commit fails", async () => {
    m.failCommit = true;
    await expect(
      getTiktokAccess(organizationId, userId, phase)
    ).resolves.toBeNull();
    expect(m.commits).toBe(1);
  });

  it("does not return or recreate a token when refresh loses the credential CAS", async () => {
    m.saved = false;
    await expect(
      getTiktokAccess(organizationId, userId, phase)
    ).resolves.toBeNull();
    expect(m.updateWhere).toHaveBeenCalledOnce();
    expect(m.insert).not.toHaveBeenCalled();
  });

  it("does not refresh an already usable token", async () => {
    assert.ok(m.row);
    m.row.accessExpiresAt = new Date(Date.now() + 600_000);
    expect(await getTiktokAccess(organizationId, userId, phase)).toMatchObject({
      refreshed: false,
    });
    expect(m.commits).toBe(1);
    expect(m.refresh).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("a missing connection never falls back to another creator", async () => {
    m.row = null;
    await expect(
      getTiktokAccess("workspace-b", "creator-b", phase)
    ).resolves.toBeNull();
    expect(new PgDialect().sqlToQuery(m.where.mock.calls[0][0]).params).toEqual(
      ["workspace-b", "creator-b"]
    );
    expect(m.refresh).not.toHaveBeenCalled();
  });

  it("keeps the existing request-owned scope for callers without the callback", async () => {
    m.active = true;
    assert.ok(m.row);
    m.row.accessExpiresAt = new Date(Date.now() + 600_000);
    expect(await getTiktokAccess(organizationId, userId)).toMatchObject({
      refreshed: false,
    });
    expect(m.commits).toBe(0);
  });
});
