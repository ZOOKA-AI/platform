import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const m = vi.hoisted(() => ({
  execute: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  phase: vi.fn(),
  transport: vi.fn(),
  tiktokRefresh: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => ({ db: m, adminDb: () => m }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: m.phase }));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: m.transport }));
vi.mock("@/lib/integrations/tiktok/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/tiktok/api")>()),
  refreshAccessToken: m.tiktokRefresh,
}));

import { createConnectorTools } from "@/lib/ai/tools/connectors";
import { createGmailTools } from "@/lib/ai/tools/google-gmail";
import { createInstagramTools } from "@/lib/ai/tools/instagram";
import { createIntegrationSetupTools } from "@/lib/ai/tools/integration-setup";
import {
  disconnectIntegration,
  getIntegrationTokens,
  listWorkspaceIntegrations,
  saveIntegrationConnection,
} from "@/lib/integrations/catalog";
import { runConnectorOperation } from "@/lib/integrations/connectors/execute";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import {
  getGoogleAuthorizedProviders,
  getGoogleConnectionHealth,
  getGoogleDriveAccessToken,
  saveGoogleDriveTokens,
} from "@/lib/integrations/google-drive/server";
import {
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
} from "@/lib/integrations/google-drive/token-response";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import {
  deleteN8nCredentials,
  getN8nCredentials,
  saveN8nCredentials,
} from "@/lib/integrations/n8n/store";
import {
  deleteOAuthConnection,
  getOAuthAccessToken,
  getStoredOAuthTokenBundle,
  saveOAuthConnection,
  updateOAuthTokensIfUnchanged,
} from "@/lib/integrations/oauth/store";
import {
  getPersonalIntegrationConnection,
  replacePersonalIntegrationTokens,
} from "@/lib/integrations/personal-store";
import {
  deleteTiktokConnection,
  getTiktokAccess,
  hasTiktokUpload,
  saveTiktokConnection,
} from "@/lib/integrations/tiktok/store";
import { restrictConnectorTools } from "@/lib/integrations/tool-access";

const org = "10000000-0000-4000-8000-000000000001";
const otherOrg = "10000000-0000-4000-8000-000000000002";
const alice = {
  organizationId: org,
  userId: "20000000-0000-4000-8000-000000000001",
};
const bob = {
  organizationId: org,
  userId: "20000000-0000-4000-8000-000000000002",
};
const outsider = { ...alice, organizationId: otherOrg };
const key = Buffer.alloc(32, 9).toString("base64");
let database: PGlite;
let activePhase = false;
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
const call = (tool: unknown, input: unknown = {}) =>
  (
    tool as { execute: (input: unknown, options: unknown) => Promise<unknown> }
  ).execute(input, {});
const principal = (actor = alice) => ({
  ...actor,
  userType: "regular",
  workspaceRole: "member",
  isPaid: false,
  agentAccessAuthorized: false,
});
const save = (
  providerId: string,
  actor = alice,
  accessToken = "synthetic-alice-credential",
  extra: Record<string, string> = {}
) =>
  saveIntegrationConnection({
    workspaceId: actor.organizationId,
    userId: actor.userId,
    providerId,
    tokens: { accessToken, ...extra },
    displayName: actor === alice ? "Alice" : "Bob",
  });

beforeAll(async () => {
  database = new PGlite();
  await database.exec(`
    CREATE ROLE zooka_app NOLOGIN; CREATE ROLE zooka_runtime NOLOGIN;
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid, PRIMARY KEY("organizationId","userId"));
    INSERT INTO "Organization" VALUES ('${org}'), ('${otherOrg}');
    INSERT INTO "User" VALUES ('${alice.userId}'), ('${bob.userId}');
    INSERT INTO "OrganizationMember" VALUES ('${org}','${alice.userId}'), ('${org}','${bob.userId}'), ('${otherOrg}','${alice.userId}');
    CREATE FUNCTION public.app_tenant_subject() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', nullif(current_setting('request.jwt.claim.sub', true), '')) $$;
    CREATE FUNCTION public.app_is_org_member(org text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path=public AS $$ SELECT EXISTS(SELECT 1 FROM "OrganizationMember" WHERE "organizationId"::text=org AND "userId"::text=current_setting('app.user_id',true)) $$;
    CREATE TABLE integration_connection (workspace_id uuid, provider text, encrypted_tokens text, connected_by text);
    INSERT INTO integration_connection VALUES ('${org}','shopify','legacy-must-not-be-read','${alice.userId}');
    CREATE TABLE integration_audit (workspace_id uuid, user_id uuid, provider text, action text, detail jsonb, created_at timestamptz DEFAULT now());
    CREATE TABLE usage_counter (workspace_id uuid, metric text, period_start date, used int, updated_at timestamptz,
      PRIMARY KEY(workspace_id,metric,period_start));
    CREATE TABLE "TikTokConnection" (id uuid DEFAULT gen_random_uuid(), "organizationId" uuid, "userId" uuid, "openId" varchar(128),
      "displayName" varchar(200), "avatarUrl" text, scopes varchar(300), "encryptedTokens" text, "accessExpiresAt" timestamp,
      "refreshExpiresAt" timestamp, "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp DEFAULT now(), UNIQUE("organizationId","userId"));
    CREATE TABLE "TikTokUpload" (id uuid DEFAULT gen_random_uuid(), "organizationId" uuid, "userId" uuid, "publishId" varchar(128));
  `);
  await database.exec(
    readFileSync(
      "lib/db/migrations/pending/0082_personal_integration_connections.sql",
      "utf8"
    )
  );
  const client = drizzle(database);
  const dialect = new PgDialect();
  m.execute.mockImplementation(async (query) => {
    const compiled = dialect.sqlToQuery(query);
    return (await database.query(compiled.sql, compiled.params)).rows;
  });
  for (const method of ["select", "insert", "update", "delete"] as const) {
    m[method].mockImplementation((...args) =>
      (client[method] as (...args: unknown[]) => unknown)(...args)
    );
  }
});
beforeEach(async () => {
  vi.clearAllMocks();
  activePhase = false;
  await database.exec(
    'DELETE FROM personal_integration_connection; DELETE FROM integration_audit; DELETE FROM usage_counter; DELETE FROM "TikTokConnection"; DELETE FROM "TikTokUpload";'
  );
  m.phase.mockImplementation(async (actor, work) => {
    if (
      typeof actor.organizationId !== "string" ||
      typeof actor.userId !== "string" ||
      activePhase
    ) {
      throw new Error("Invalid or overlapping fixture database phase");
    }
    activePhase = true;
    try {
      return await work();
    } finally {
      activePhase = false;
    }
  });
  m.transport.mockImplementation(async () => {
    if (activePhase) {
      throw new Error("Provider request inside a fixture database phase");
    }
    return response({
      data: { products: { nodes: [] } },
      id: "synthetic-profile",
      username: "alice",
    });
  });
  vi.stubGlobal("fetch", m.transport);
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "synthetic-client");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv(
    "GOOGLE_DRIVE_REDIRECT_URI",
    "https://app.example.invalid/api/integrations/google-drive/callback"
  );
  vi.stubEnv("AUTH_SECRET", "synthetic-auth");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await database.close();
});

describe("personal providers with actual SQL and encrypted storage", () => {
  it("lets Free Chat read its own declarative connector and refuses same-workspace, other-workspace and missing actors", async () => {
    await save(
      "shopify",
      alice,
      "synthetic-token|synthetic-shop.myshopify.com"
    );
    const read = (actor = alice) =>
      runConnectorOperation({
        workspaceId: actor.organizationId,
        providerId: "shopify",
        operationId: "list_products",
        runDb: integrationDbPhases(actor),
      });
    expect(await read()).toMatchObject({
      ok: true,
      count: 0,
      summary: { items: [], count: 0 },
    });
    for (const actor of [bob, outsider]) {
      expect(await read(actor)).toMatchObject({ code: "not_connected" });
    }
    expect(
      await runConnectorOperation({
        workspaceId: org,
        providerId: "shopify",
        operationId: "list_products",
      })
    ).toMatchObject({ code: "not_connected" });
    expect(
      await runConnectorOperation({
        workspaceId: org,
        userId: bob.userId,
        providerId: "shopify",
        operationId: "list_products",
        runDb: integrationDbPhases(alice),
      })
    ).toMatchObject({ code: "not_connected" });
    expect(m.transport).toHaveBeenCalledTimes(1);
  });

  it("enforces current-user ownership inside the real Free Chat policy-wrapped Instagram tool", async () => {
    await save("instagram", alice, "synthetic-instagram", {
      igUserId: "synthetic-profile",
    });
    const own = restrictConnectorTools(
      createInstagramTools(org, alice.userId),
      principal()
    );
    const other = restrictConnectorTools(
      createInstagramTools(org, bob.userId),
      principal(bob)
    );
    expect(own.publishToInstagram).toBeUndefined();
    expect(await call(own.readInstagramProfile)).toMatchObject({
      username: "alice",
    });
    expect(await call(other.readInstagramProfile)).toHaveProperty("error");
    expect(m.transport).toHaveBeenCalledTimes(1);
  });

  it.each(["shopify", "instagram"])(
    "ignores a late %s refusal after the owner reconnects",
    async (providerId) => {
      const oldToken =
        providerId === "shopify"
          ? "synthetic-old|synthetic-shop.myshopify.com"
          : "synthetic-old";
      const newToken =
        providerId === "shopify"
          ? "synthetic-new|synthetic-shop.myshopify.com"
          : "synthetic-new";
      await save(providerId, alice, oldToken, {
        igUserId: "synthetic-profile",
      });
      m.transport.mockImplementation(async () => {
        await save(providerId, alice, newToken, {
          igUserId: "synthetic-profile",
        });
        return response({ error: { message: "Old credential refused" } }, 401);
      });
      if (providerId === "shopify") {
        expect(
          await runConnectorOperation({
            workspaceId: org,
            providerId,
            operationId: "list_products",
            runDb: integrationDbPhases(alice),
          })
        ).toMatchObject({ ok: false });
      } else {
        expect(
          await call(
            createInstagramTools(org, alice.userId).readInstagramProfile
          )
        ).toHaveProperty("error");
      }
      expect(
        await getPersonalIntegrationConnection(alice, providerId)
      ).toMatchObject({ status: "connected", lastError: null });
      expect(
        await getIntegrationTokens(org, providerId, alice.userId)
      ).toMatchObject({ accessToken: newToken });
    }
  );

  it("does not adopt legacy tokens, overwrite another user's account or disconnect their row", async () => {
    expect(await getIntegrationTokens(org, "shopify", alice.userId)).toBeNull();
    await save("shopify");
    await save("shopify", bob, "synthetic-bob-credential");
    expect(
      await getIntegrationTokens(org, "shopify", alice.userId)
    ).toMatchObject({ accessToken: "synthetic-alice-credential" });
    await disconnectIntegration(org, "shopify", bob.userId);
    expect(await getIntegrationTokens(org, "shopify", bob.userId)).toBeNull();
    expect(
      await getIntegrationTokens(org, "shopify", alice.userId)
    ).not.toBeNull();
    const legacy = await database.query(
      "SELECT encrypted_tokens FROM integration_connection"
    );
    expect(legacy.rows).toEqual([
      { encrypted_tokens: "legacy-must-not-be-read" },
    ]);
    expect(
      JSON.stringify(await listWorkspaceIntegrations(org, alice.userId))
    ).not.toContain("synthetic-alice-credential");
  });

  it("binds OAuth read, refresh CAS and strict revoke to the exact owner", async () => {
    await saveOAuthConnection({
      organizationId: org,
      userId: alice.userId,
      provider: "github",
      tokens: {
        accessToken: "synthetic-old",
        refreshToken: "synthetic-refresh",
      },
      accountId: "synthetic-account",
      accountName: "Alice",
      avatarUrl: null,
      scopes: "repo",
      tokenExpiresAt: null,
    });
    const current = await getStoredOAuthTokenBundle(
      org,
      "github",
      alice.userId
    );
    assert.ok(current);
    expect(await getOAuthAccessToken(org, "github", bob.userId)).toBeNull();
    const update = {
      organizationId: org,
      userId: alice.userId,
      provider: "github" as const,
      connectionId: current.connectionId,
      previousEncryptedTokens: current.encryptedTokens,
      tokens: { accessToken: "synthetic-new" },
      tokenExpiresAt: new Date(Date.now() + 60_000),
    };
    expect(
      await updateOAuthTokensIfUnchanged({ ...update, userId: bob.userId })
    ).toBe(false);
    expect(await updateOAuthTokensIfUnchanged(update)).toBe(true);
    expect(await deleteOAuthConnection(org, "github", bob.userId)).toBe(false);
    expect(await getOAuthAccessToken(org, "github", alice.userId)).toBe(
      "synthetic-new"
    );
  });

  it("keeps n8n credentials and deletion personal for regular members", async () => {
    expect(
      await saveN8nCredentials(
        org,
        { baseUrl: "https://alice.example.invalid", apiKey: "synthetic-a" },
        alice.userId
      )
    ).toBe(true);
    expect(await getN8nCredentials(org, bob.userId)).toBeNull();
    expect(
      await saveN8nCredentials(
        org,
        { baseUrl: "https://bob.example.invalid", apiKey: "synthetic-b" },
        bob.userId
      )
    ).toBe(true);
    expect(await deleteN8nCredentials(org, bob.userId)).toBe(true);
    expect(await getN8nCredentials(org, alice.userId)).toMatchObject({
      baseUrl: "https://alice.example.invalid",
    });
  });

  it("recognizes Gmail read-only consent but refuses send before provider I/O", async () => {
    await saveGoogleDriveTokens(
      org,
      {
        accessToken: "synthetic-google",
        refreshToken: "synthetic-refresh",
        expiresAt: Date.now() + 600_000,
        scope: `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SCOPE}`,
      },
      alice.userId
    );
    expect(
      await getGoogleAuthorizedProviders(org, integrationDbPhases(alice))
    ).toEqual(["google_drive", "gmail"]);
    expect(
      await getGoogleDriveAccessToken(org, integrationDbPhases(bob))
    ).toBeNull();
    expect(
      await getGoogleDriveAccessToken(
        org,
        integrationDbPhases(alice),
        GOOGLE_GMAIL_SEND_SCOPE
      )
    ).toBeNull();
    const tools = createGmailTools(org, alice.userId);
    expect(
      await call(tools.sendGmailMessage, {
        to: "recipient@example.invalid",
        subject: "Synthetic",
        body: "Synthetic",
      })
    ).toHaveProperty("error");
    expect(m.transport).not.toHaveBeenCalled();
  });

  it("does not display read access for a stored send-only grant, but leaves it manageable", async () => {
    await saveGoogleDriveTokens(
      org,
      {
        accessToken: "synthetic-send",
        refreshToken: "synthetic-refresh",
        expiresAt: Date.now() + 600_000,
        scope: GOOGLE_GMAIL_SEND_SCOPE,
      },
      alice.userId
    );
    expect(
      await getGoogleConnectionHealth(org, integrationDbPhases(alice))
    ).toMatchObject({ hasGrant: true, providers: [] });
    expect(
      await getGoogleConnectionHealth(org, integrationDbPhases(bob))
    ).toMatchObject({ hasGrant: false, providers: [] });
  });

  it("reflects narrower refresh scopes immediately and never adds ungranted access", async () => {
    await saveGoogleDriveTokens(
      org,
      {
        accessToken: "synthetic-old",
        refreshToken: "synthetic-refresh",
        expiresAt: 0,
        scope: `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SCOPE}`,
      },
      alice.userId
    );
    m.transport.mockResolvedValueOnce(
      response({
        access_token: "synthetic-new",
        refresh_token: "synthetic-rotated",
        expires_in: 5,
        scope: GOOGLE_GMAIL_SCOPE,
      })
    );
    expect(
      await getGoogleConnectionHealth(org, integrationDbPhases(alice))
    ).toMatchObject({ providers: ["gmail"], usable: true });
    m.transport.mockResolvedValueOnce(
      response({
        access_token: "synthetic-broad",
        expires_in: 3600,
        scope: `${GOOGLE_GMAIL_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`,
      })
    );
    expect(
      await getGoogleDriveAccessToken(
        org,
        integrationDbPhases(alice),
        GOOGLE_GMAIL_SCOPE
      )
    ).toBeNull();
    m.transport.mockResolvedValueOnce(
      response({ access_token: "synthetic-narrow", expires_in: 3600 })
    );
    expect(
      await getGoogleDriveAccessToken(
        org,
        integrationDbPhases(alice),
        GOOGLE_GMAIL_SCOPE
      )
    ).toBe("synthetic-narrow");
    expect(String(m.transport.mock.calls.at(-1)?.[1]?.body)).toContain(
      "refresh_token=synthetic-rotated"
    );
    expect(
      await getGoogleAuthorizedProviders(org, integrationDbPhases(alice))
    ).toEqual(["gmail"]);
  });

  it("does not resurrect a disconnected Google grant during refresh", async () => {
    await saveGoogleDriveTokens(
      org,
      {
        accessToken: "synthetic-expired",
        refreshToken: "synthetic-refresh",
        expiresAt: 0,
        scope: GOOGLE_DRIVE_SCOPE,
      },
      alice.userId
    );
    m.transport.mockImplementation(async () => {
      assert.equal(activePhase, false);
      await disconnectIntegration(org, "google_drive", alice.userId);
      return response({ access_token: "synthetic-late", expires_in: 3600 });
    });
    expect(
      await getGoogleDriveAccessToken(org, integrationDbPhases(alice))
    ).toBeNull();
    expect(
      await getPersonalIntegrationConnection(alice, "google_drive")
    ).toBeNull();
  });

  it("does not revoke a newer Google refresh after a late invalid_grant", async () => {
    await saveGoogleDriveTokens(
      org,
      {
        accessToken: "synthetic-expired",
        refreshToken: "synthetic-refresh",
        expiresAt: 0,
        scope: GOOGLE_DRIVE_SCOPE,
      },
      alice.userId
    );
    m.transport.mockImplementation(async () => {
      const original = await getPersonalIntegrationConnection(
        alice,
        "google_drive"
      );
      assert.ok(original);
      await replacePersonalIntegrationTokens({
        actor: alice,
        providerId: "google_drive",
        connectionId: original.connectionId,
        previousEncryptedTokens: original.encryptedTokens,
        encryptedTokens: "synthetic-newer-version",
        expiresAt: new Date(Date.now() + 600_000),
      });
      return response({ error: "invalid_grant" }, 400);
    });
    expect(
      await getGoogleDriveAccessToken(org, integrationDbPhases(alice))
    ).toBeNull();
    expect(
      await getPersonalIntegrationConnection(alice, "google_drive")
    ).toMatchObject({ encryptedTokens: "synthetic-newer-version" });
  });

  it("returns only the caller's status and safe Chat setup links", async () => {
    await save("instagram", alice, "synthetic-instagram", {
      igUserId: "synthetic-profile",
    });
    await save("slack", bob, "synthetic-slack");
    const own = await getLiveIntegrationStatus(org, {
      googleConfigured: false,
      runDb: integrationDbPhases(alice),
    });
    const other = await getLiveIntegrationStatus(org, {
      googleConfigured: false,
      runDb: integrationDbPhases(bob),
    });
    expect([...own.connected]).toEqual(["instagram"]);
    expect([...other.connected]).toEqual(["slack"]);
    const link = await call(
      createIntegrationSetupTools(org, bob.userId, { chatId: "synthetic-chat" })
        .getIntegrationConnectLink,
      { providerId: "github" }
    );
    expect(link).toMatchObject({
      connected: false,
      url: "/api/integrations/github/connect?returnTo=%2Fchat%2Fsynthetic-chat",
    });
    const matrix = (await call(
      createConnectorTools(org, bob.userId).listConnectorMatrix
    )) as { rows: Array<{ providerId: string; connected: boolean }> };
    expect(
      matrix.rows.find((row) => row.providerId === "instagram")?.connected
    ).toBe(false);
    expect(
      matrix.rows.find((row) => row.providerId === "slack")?.connected
    ).toBe(true);
  });

  it("does not expose another creator's TikTok upload or refresh into a deleted connection", async () => {
    const expired = {
      accessToken: "synthetic-expired",
      refreshToken: "synthetic-refresh",
      openId: "synthetic-open",
      scope: "video.upload",
      accessExpiresAt: new Date(0),
      refreshExpiresAt: new Date(Date.now() + 600_000),
    };
    await saveTiktokConnection({
      ...alice,
      tokens: expired,
      account: {
        openId: expired.openId,
        unionId: null,
        displayName: "Alice",
        avatarUrl: null,
      },
    });
    await database.query(
      'INSERT INTO "TikTokUpload" ("organizationId","userId","publishId") VALUES ($1,$2,$3)',
      [org, alice.userId, "synthetic-publish"]
    );
    expect(await hasTiktokUpload(org, alice.userId, "synthetic-publish")).toBe(
      true
    );
    expect(await hasTiktokUpload(org, bob.userId, "synthetic-publish")).toBe(
      false
    );
    expect(
      await getTiktokAccess(org, bob.userId, integrationDbPhases(bob))
    ).toBeNull();
    m.tiktokRefresh.mockImplementation(async () => {
      assert.equal(activePhase, false);
      await deleteTiktokConnection(org, alice.userId);
      return {
        ok: true,
        value: {
          ...expired,
          accessToken: "synthetic-late",
          accessExpiresAt: new Date(Date.now() + 600_000),
        },
      };
    });
    expect(
      await getTiktokAccess(org, alice.userId, integrationDbPhases(alice))
    ).toBeNull();
    expect(
      (await database.query('SELECT * FROM "TikTokConnection"')).rows
    ).toEqual([]);
  });
  it("does not claim TikTok disconnected when deletion leaves the exact owner's row", async () => {
    const tokens = {
      accessToken: "synthetic-access",
      refreshToken: "synthetic-refresh",
      openId: "synthetic-open",
      scope: "video.upload",
      accessExpiresAt: new Date(Date.now() + 600_000),
      refreshExpiresAt: new Date(Date.now() + 600_000),
    };
    await saveTiktokConnection({
      ...alice,
      tokens,
      account: {
        openId: tokens.openId,
        unionId: null,
        displayName: "Alice",
        avatarUrl: null,
      },
    });
    await database.exec(
      'CREATE RULE keep_tiktok AS ON DELETE TO "TikTokConnection" DO INSTEAD NOTHING'
    );
    try {
      expect(await deleteTiktokConnection(org, alice.userId)).toBe(false);
      expect(
        await getTiktokAccess(org, alice.userId, integrationDbPhases(alice))
      ).not.toBeNull();
    } finally {
      await database.exec('DROP RULE keep_tiktok ON "TikTokConnection"');
    }
    expect(await deleteTiktokConnection(org, alice.userId)).toBe(true);
    expect(await deleteTiktokConnection(org, alice.userId)).toBe(true);
  });
});
