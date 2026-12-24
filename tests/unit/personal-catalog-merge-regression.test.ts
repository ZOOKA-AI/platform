import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  read: vi.fn(),
  list: vi.fn(),
  save: vi.fn(),
  replace: vi.fn(),
  touch: vi.fn(),
  error: vi.fn(),
  revoke: vi.fn(),
  query: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  db: { execute: m.query },
  adminDb: () => ({ execute: m.query }),
}));
vi.mock("@/lib/integrations/personal-store", () => ({
  getPersonalIntegrationConnection: m.read,
  listPersonalIntegrationConnections: m.list,
  savePersonalIntegrationConnection: m.save,
  replacePersonalIntegrationTokens: m.replace,
  touchPersonalIntegrationConnection: m.touch,
  markPersonalIntegrationError: m.error,
  revokePersonalIntegrationConnection: m.revoke,
}));

import {
  disconnectIntegration,
  encryptTokens,
  getIntegrationTokens,
  hasIntegrationAccessToken,
  listWorkspaceIntegrations,
  saveIntegrationConnection,
  updateIntegrationTokensIfUnchanged,
} from "@/lib/integrations/catalog";

const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const actor = { organizationId: org, userId: user };
const version = {
  connectionId: "33333333-3333-4333-8333-333333333333",
  encryptedTokens: "fixture-version",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 11).toString("base64"));
  m.query.mockImplementation(() => {
    throw new Error("legacy workspace access must not be used");
  });
  m.list.mockResolvedValue([]);
  m.read.mockResolvedValue(null);
});

it("lists only personal metadata with full actor identity and no legacy credential query", async () => {
  m.list.mockResolvedValue([
    {
      providerId: "github",
      displayName: "Fixture",
      scopes: [],
      status: "connected",
      accountEmail: null,
      expiresAt: null,
      lastUsedAt: null,
      lastError: null,
    },
  ]);
  expect(await listWorkspaceIntegrations(org, user)).toMatchObject([
    { providerId: "github" },
  ]);
  expect(m.list).toHaveBeenCalledWith(actor);
  expect(m.query).not.toHaveBeenCalled();
});

it.each([null, ""])(
  "does not query credentials when the actor is missing (%s)",
  async (id) => {
    expect(await getIntegrationTokens(org, "github", id)).toBeNull();
    expect(await hasIntegrationAccessToken(org, "github", id)).toBe(false);
    expect(m.read).not.toHaveBeenCalled();
    expect(m.query).not.toHaveBeenCalled();
  }
);

it.each(["bad", "12345|synthetic-token"])(
  "preserves WhatsApp validation on the personal store (%s)",
  async (token) => {
    m.read.mockResolvedValue({
      ...version,
      status: "connected",
      encryptedTokens: encryptTokens({ accessToken: token }),
    });
    expect(await hasIntegrationAccessToken(org, "whatsapp", user)).toBe(
      token.includes("|")
    );
    expect(m.read).toHaveBeenCalledWith(actor, "whatsapp");
    expect(m.query).not.toHaveBeenCalled();
  }
);

it("reads the exact personal grant and binds usage touches to its version", async () => {
  const row = {
    ...version,
    encryptedTokens: encryptTokens({ accessToken: "synthetic-personal-value" }),
  };
  m.read.mockResolvedValue(row);
  expect(await getIntegrationTokens(org, "github", user)).toEqual({
    accessToken: "synthetic-personal-value",
  });
  expect(m.read).toHaveBeenCalledWith(actor, "github");
  expect(m.touch).toHaveBeenCalledWith(actor, "github", row);
  expect(m.query).not.toHaveBeenCalled();
});

it("saves and revokes the authenticated member without adopting workspace grants", async () => {
  m.query.mockResolvedValue([]); // bounded noncredential audit write only
  await saveIntegrationConnection({
    workspaceId: org,
    userId: user,
    providerId: "github",
    tokens: { accessToken: "synthetic-value" },
  });
  expect(m.save).toHaveBeenCalledWith(
    expect.objectContaining({ actor, providerId: "github", source: "token" })
  );
  m.revoke.mockResolvedValue(true);
  expect(await disconnectIntegration(org, "github", user)).toBe(true);
  expect(m.revoke).toHaveBeenCalledWith(actor, "github");
});

it("retains compare-and-swap identity for renewed personal grants", async () => {
  m.replace.mockResolvedValue(true);
  expect(
    await updateIntegrationTokensIfUnchanged({
      workspaceId: org,
      userId: user,
      providerId: "github",
      connectionId: version.connectionId,
      previousEncryptedTokens: version.encryptedTokens,
      tokens: { accessToken: "synthetic-new" },
      expiresAt: null,
    })
  ).toBe(true);
  expect(m.replace).toHaveBeenCalledWith(
    expect.objectContaining({
      actor,
      connectionId: version.connectionId,
      previousEncryptedTokens: version.encryptedTokens,
    })
  );
});

afterEach(() => vi.unstubAllEnvs());

it.each(["bad", "12345|synthetic-token"])(
  "checks WhatsApp badges without disclosing personal material (%s)",
  async (token) => {
    const encryptedTokens = encryptTokens({ accessToken: token });
    m.list.mockResolvedValue([
      {
        providerId: "whatsapp",
        status: "connected",
        scopes: [],
        lastError: null,
      },
    ]);
    m.read.mockResolvedValue({
      ...version,
      encryptedTokens,
      status: "connected",
    });
    const rows = await listWorkspaceIntegrations(org, user);
    expect(rows[0].status).toBe(token.includes("|") ? "connected" : "error");
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(encryptedTokens);
    expect(m.read).toHaveBeenCalledWith(actor, "whatsapp");
  }
);

it("keeps no-record-use reads read-only and never uses another actor", async () => {
  m.read.mockResolvedValue({
    ...version,
    encryptedTokens: encryptTokens({ accessToken: "synthetic-personal" }),
  });
  await getIntegrationTokens(org, "github", user, { recordUse: false });
  expect(m.touch).not.toHaveBeenCalled();
  await getIntegrationTokens(
    org,
    "github",
    "44444444-4444-4444-8444-444444444444",
    { recordUse: false }
  );
  expect(m.read.mock.calls.map((call) => call[0].userId)).toEqual([
    user,
    "44444444-4444-4444-8444-444444444444",
  ]);
});
