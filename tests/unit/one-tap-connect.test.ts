import { beforeEach, describe, expect, test, vi } from "vitest";
import { requireTestFixture, requireTestMethod } from "./require-test-fixture";

vi.mock("server-only", () => ({}));

const {
  requireWorkspaceRole,
  saveIntegrationConnection,
  getIntegrationTokens,
  readActiveTokenSnapshot,
  replaceTokensIfUnchanged,
  guardedFetch,
  getWorkspaceEntitlements,
} = vi.hoisted(() => ({
  requireWorkspaceRole: vi.fn(),
  saveIntegrationConnection: vi.fn(),
  getIntegrationTokens: vi.fn(),
  readActiveTokenSnapshot: vi.fn(),
  replaceTokensIfUnchanged: vi.fn(),
  guardedFetch: vi.fn(),
  getWorkspaceEntitlements: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({ requireWorkspaceRole }));
vi.mock("@/lib/integrations/catalog", () => ({
  saveIntegrationConnection,
  getIntegrationTokens,
  readActiveTokenSnapshot,
  replaceTokensIfUnchanged,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_context: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch }));
vi.mock("@/lib/saas/entitlements", () => ({ getWorkspaceEntitlements }));

import { getConnectorSpec } from "@/lib/integrations/connectors/registry";
import { getTokenRenewer } from "@/lib/integrations/connectors/token-refresh";
import {
  APP_CONNECT,
  isAppConnectConfigured,
  isAppConnectProviderId,
  oauthTokenMetadata,
  pkceChallengeFor,
} from "@/lib/integrations/oauth/app-connect";
import { appConnectRenewer } from "@/lib/integrations/oauth/app-connect-refresh";
import {
  finishAppConnect,
  startAppConnect,
} from "@/lib/integrations/oauth/app-connect-routes";

const ORIGIN = "https://app.example.test";
const runDb = <T>(fn: () => Promise<T>) => fn();
const client = {
  clientId: "cid",
  clientSecret: "test-only-secret",
  redirectUri: `${ORIGIN}/api/integrations/x/callback`,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-only-auth-secret");
  vi.stubEnv("HUBSPOT_CLIENT_ID", "hub-client");
  vi.stubEnv("HUBSPOT_CLIENT_SECRET", "test-only-hub-secret");
  vi.stubEnv("AIRTABLE_CLIENT_ID", "air-client");
  vi.stubEnv("AIRTABLE_CLIENT_SECRET", "test-only-air-secret");
  requireWorkspaceRole.mockResolvedValue({
    organizationId: "org-a",
    user: { id: "user-a", type: "regular" },
    role: "owner",
  });
  getWorkspaceEntitlements.mockResolvedValue({ canConnectIntegrations: true });
  replaceTokensIfUnchanged.mockResolvedValue(true);
});

/** The active row a renewal reads: its ciphertext version and the decrypted credential. */
function stored(tokens: Record<string, unknown>) {
  readActiveTokenSnapshot.mockResolvedValue({ encrypted: "v1.stored", tokens });
}

describe("one-tap connect providers", () => {
  test("HubSpot and Airtable are one-tap providers once their app is registered", () => {
    expect(isAppConnectProviderId("hubspot")).toBe(true);
    expect(isAppConnectProviderId("airtable")).toBe(true);
    expect(isAppConnectConfigured("hubspot")).toBe(true);
    expect(isAppConnectConfigured("airtable", {})).toBe(false);
  });

  test("HubSpot asks only for read scopes and sends the secret in the form body", () => {
    const authorize = new URL(
      APP_CONNECT.hubspot.authorizeUrl({ client, state: "s1", shop: null })
    );
    expect(authorize.origin + authorize.pathname).toBe(
      "https://app.hubspot.com/oauth/authorize"
    );
    expect(authorize.searchParams.get("scope")).toBe(
      "oauth crm.objects.contacts.read crm.objects.deals.read"
    );
    const exchange = APP_CONNECT.hubspot.tokenRequest({
      client,
      code: "c",
      shop: null,
    });
    expect(exchange.url).toBe("https://api.hubapi.com/oauth/v1/token");
    const body = new URLSearchParams(String(exchange.init.body));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("client_secret")).toBe("test-only-secret");
    const refresh = requireTestMethod(
      APP_CONNECT.hubspot,
      "refreshRequest"
    )({
      client,
      refreshToken: "r1",
    });
    const refreshBody = new URLSearchParams(String(refresh.init.body));
    expect(refreshBody.get("grant_type")).toBe("refresh_token");
    expect(refreshBody.get("refresh_token")).toBe("r1");
  });

  test("Airtable uses PKCE and Basic client auth", () => {
    expect(APP_CONNECT.airtable.pkce).toBe(true);
    const authorize = new URL(
      APP_CONNECT.airtable.authorizeUrl({
        client,
        state: "s1",
        shop: null,
        codeChallenge: "ch",
      })
    );
    expect(authorize.origin + authorize.pathname).toBe(
      "https://airtable.com/oauth2/v1/authorize"
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("scope")).toBe(
      "data.records:read schema.bases:read"
    );
    const exchange = APP_CONNECT.airtable.tokenRequest({
      client,
      code: "c",
      shop: null,
      codeVerifier: "v",
    });
    const headers = exchange.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from("cid:test-only-secret").toString("base64")}`
    );
    expect(
      new URLSearchParams(String(exchange.init.body)).get("code_verifier")
    ).toBe("v");
  });

  test("token metadata reads refresh and expiry and never invents one", () => {
    expect(
      oauthTokenMetadata({ refresh_token: "r", expires_in: 1800 }, 0)
    ).toEqual({
      refreshToken: "r",
      expiresAt: new Date(1_800_000).toISOString(),
    });
    expect(oauthTokenMetadata({})).toEqual({
      refreshToken: undefined,
      expiresAt: null,
    });
  });

  test("an Airtable token alone parses; a half-named table does not", () => {
    const spec = requireTestFixture(getConnectorSpec("airtable"));
    expect(spec.parse("tok")).toEqual({ token: "tok" });
    expect(() => spec.parse("tok|appBase")).toThrow(
      /missing credential fields/
    );
    const records = spec.operations.find((op) => op.id === "list_records");
    expect(records?.requiredCredentialField).toBe("tableId");
  });

  test("both providers renew without the owner", () => {
    expect(getTokenRenewer("hubspot")).toBeTypeOf("function");
    expect(getTokenRenewer("airtable")).toBeTypeOf("function");
  });
});

describe("HubSpot one-tap round trip", () => {
  test("stores the token, refresh token and the redirect it was made on", async () => {
    const start = await startAppConnect(
      new Request(`${ORIGIN}/api/integrations/hubspot/connect`),
      "hubspot"
    );
    const location = new URL(start.headers.get("location") ?? "");
    expect(location.searchParams.get("redirect_uri")).toBe(
      `${ORIGIN}/api/integrations/hubspot/callback`
    );
    const cookie =
      /oauth_state_hubspot=([^;]+)/.exec(
        start.headers.get("set-cookie") ?? ""
      )?.[1] ?? "";
    guardedFetch
      .mockResolvedValueOnce(
        json({
          access_token: "hub-access",
          refresh_token: "hub-refresh",
          expires_in: 1800,
        })
      )
      .mockResolvedValueOnce(json({ results: [{ id: "1" }] }));
    const state = location.searchParams.get("state") ?? "";
    const response = await finishAppConnect(
      new Request(
        `${ORIGIN}/api/integrations/hubspot/callback?code=c1&state=${state}`,
        {
          headers: { cookie: `oauth_state_hubspot=${cookie}` },
        }
      ),
      "hubspot"
    );
    expect(response.headers.get("location")).toContain("hubspot=success");
    expect(guardedFetch.mock.calls[1][0]).toBe(
      "https://api.hubapi.com/crm/v3/objects/contacts?limit=1"
    );
    expect(saveIntegrationConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: "hubspot",
        tokens: expect.objectContaining({
          accessToken: "hub-access",
          refreshToken: "hub-refresh",
          connectedVia: "oauth",
          oauthRedirectUri: `${ORIGIN}/api/integrations/hubspot/callback`,
        }),
      })
    );
  });
});

describe("one-tap renewal", () => {
  test("renews with the stored refresh token and keeps the rotated one", async () => {
    stored({
      accessToken: "old",
      tokenType: "bearer",
      connectedVia: "oauth",
      refreshToken: "r-old",
      oauthRedirectUri: `${ORIGIN}/api/integrations/airtable/callback`,
    });
    guardedFetch.mockResolvedValueOnce(
      json({ access_token: "new", refresh_token: "r-new", expires_in: 3600 })
    );
    expect(await appConnectRenewer("airtable")("org-a", runDb)).toBe("new");
    expect(guardedFetch.mock.calls[0][0]).toBe(
      "https://airtable.com/oauth2/v1/token"
    );
    expect(replaceTokensIfUnchanged).toHaveBeenCalledWith(
      expect.objectContaining({
        previousEncrypted: "v1.stored",
        providerId: "airtable",
        tokens: expect.objectContaining({
          accessToken: "new",
          refreshToken: "r-new",
        }),
      })
    );
  });

  test("echoes the redirect the connection was made on", async () => {
    stored({
      accessToken: "old",
      connectedVia: "oauth",
      refreshToken: "r",
      oauthRedirectUri:
        "https://platform.example.test/api/integrations/hubspot/callback",
    });
    guardedFetch.mockResolvedValueOnce(
      json({ access_token: "new", expires_in: 1800 })
    );
    await appConnectRenewer("hubspot")("org-a", runDb);
    const body = new URLSearchParams(
      String(guardedFetch.mock.calls[0][1].body)
    );
    expect(body.get("redirect_uri")).toBe(
      "https://platform.example.test/api/integrations/hubspot/callback"
    );
  });

  test("does nothing for a pasted key, without the app, or when refused", async () => {
    stored({ accessToken: "pat-x", tokenType: "bearer" });
    expect(await appConnectRenewer("hubspot")("org-a", runDb)).toBeNull();
    stored({
      accessToken: "old",
      connectedVia: "oauth",
      refreshToken: "r",
    });
    guardedFetch.mockResolvedValueOnce(json({ error: "invalid_grant" }, 400));
    expect(await appConnectRenewer("hubspot")("org-a", runDb)).toBeNull();
    vi.stubEnv("HUBSPOT_CLIENT_SECRET", "");
    expect(await appConnectRenewer("hubspot")("org-a", runDb)).toBeNull();
    expect(replaceTokensIfUnchanged).not.toHaveBeenCalled();
  });
});

describe("renewal never overwrites a newer state", () => {
  const grant = {
    accessToken: "old",
    connectedVia: "oauth",
    refreshToken: "r-old",
  };

  test("a disconnect or reconnect during the exchange drops this result", async () => {
    stored(grant);
    replaceTokensIfUnchanged.mockResolvedValue(false);
    guardedFetch.mockResolvedValueOnce(
      json({ access_token: "new", refresh_token: "r-new" })
    );
    // The credential that was not stored is never handed back for a retry.
    expect(await appConnectRenewer("airtable")("org-a", runDb)).toBeNull();
    expect(saveIntegrationConnection).not.toHaveBeenCalled();
  });

  test("a disconnected connection is not renewed at all", async () => {
    readActiveTokenSnapshot.mockResolvedValue(null);
    expect(await appConnectRenewer("airtable")("org-a", runDb)).toBeNull();
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  test("parallel reads in one process spend the refresh token once", async () => {
    stored(grant);
    let release: (value: Response) => void = () => undefined;
    guardedFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      })
    );
    const renew = appConnectRenewer("airtable");
    const both = Promise.all([renew("org-a", runDb), renew("org-a", runDb)]);
    await Promise.resolve();
    release(json({ access_token: "new", refresh_token: "r-new" }));
    expect(await both).toEqual(["new", "new"]);
    expect(guardedFetch).toHaveBeenCalledTimes(1);
    expect(replaceTokensIfUnchanged).toHaveBeenCalledTimes(1);
  });

  test("another workspace's renewal is separate", async () => {
    stored(grant);
    guardedFetch.mockImplementation(async () => json({ access_token: "new" }));
    await Promise.all([
      appConnectRenewer("airtable")("org-a", runDb),
      appConnectRenewer("airtable")("org-b", runDb),
    ]);
    expect(
      readActiveTokenSnapshot.mock.calls.map((call) => call[0]).sort()
    ).toEqual(["org-a", "org-b"]);
    expect(
      replaceTokensIfUnchanged.mock.calls
        .map((call) => call[0].workspaceId)
        .sort()
    ).toEqual(["org-a", "org-b"]);
  });
});

test("pkce helper is shared", () => {
  expect(pkceChallengeFor("abc")).toMatch(/^[A-Za-z0-9_-]+$/);
});
