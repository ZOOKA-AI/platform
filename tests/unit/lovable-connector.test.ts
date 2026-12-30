import { createHash } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { requireTestFixture } from "./require-test-fixture";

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

import { CONNECTOR_SPECS } from "@/lib/integrations/connectors/registry";
import { getTokenRenewer } from "@/lib/integrations/connectors/token-refresh";
import {
  lovableTokenMetadata,
  renewLovableAccessToken,
} from "@/lib/integrations/lovable/token-refresh";
import {
  APP_CONNECT,
  isAppConnectConfigured,
  pkceChallengeFor,
} from "@/lib/integrations/oauth/app-connect";
import {
  finishAppConnect,
  startAppConnect,
} from "@/lib/integrations/oauth/app-connect-routes";

const ORIGIN = "https://app.example.test";
const runDb = <T>(fn: () => Promise<T>) => fn();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const spec = CONNECTOR_SPECS.find((entry) => entry.providerId === "lovable");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-only-auth-secret");
  vi.stubEnv("LOVABLE_CLIENT_ID", "lovable-client");
  vi.stubEnv("LOVABLE_CLIENT_SECRET", "test-only-lovable-secret");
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

describe("Lovable connector spec", () => {
  test("is read-only and sends the versioned bearer header", () => {
    expect(spec).toBeDefined();
    expect(spec?.operations.every((op) => op.kind === "read")).toBe(true);
    expect(spec?.scopes).toEqual([
      "openid",
      "profile",
      "email",
      "offline",
      "workspaces:read",
      "projects:read",
    ]);
    expect(spec?.auth).toEqual({
      kind: "headers",
      headers: {
        Authorization: "Bearer {token}",
        "Lovable-Version": "2026-09-11",
      },
    });
  });

  test("an API key verifies against /v1/token, an OAuth token against userinfo", () => {
    const key = requireTestFixture(spec).parse(
      "lov_abcdefghijklmnopqrstuvwxyz|ws_123"
    );
    expect(key).toEqual({
      token: "lov_abcdefghijklmnopqrstuvwxyz",
      workspaceId: "ws_123",
    });
    expect(requireTestFixture(spec).verify.url(key)).toBe(
      "https://api.lovable.dev/v1/token"
    );
    expect(
      requireTestFixture(spec).verify.url(
        requireTestFixture(spec).parse("eyJhbGciOiJSUzI1NiJ9.oauth")
      )
    ).toBe("https://lovable.dev/oauth/userinfo");
  });

  test("names the account from either identity shape", () => {
    expect(
      requireTestFixture(spec).describe({ owner: { id: "u1", name: "Rana" } })
        .accountName
    ).toBe("Rana");
    expect(
      requireTestFixture(spec).describe({ sub: "u2", email: "a@example.test" })
    ).toMatchObject({
      accountId: "u2",
      accountName: "a@example.test",
    });
  });

  test("project listing needs a workspace and encodes it", () => {
    const projects = requireTestFixture(spec).operations.find(
      (op) => op.id === "list_projects"
    );
    expect(projects?.requiredCredentialField).toBe("workspaceId");
    expect(projects?.url({ token: "t", workspaceId: "ws/1" })).toBe(
      "https://api.lovable.dev/v1/projects?workspace_id=ws%2F1&limit=50"
    );
  });

  test("an OAuth grant can be renewed without the owner", () => {
    expect(getTokenRenewer("lovable")).toBe(renewLovableAccessToken);
  });
});

describe("Lovable one-click connect", () => {
  test("is offered only once ZOOKA's Lovable app is registered", () => {
    expect(isAppConnectConfigured("lovable")).toBe(true);
    expect(isAppConnectConfigured("lovable", {})).toBe(false);
    expect(APP_CONNECT.lovable.pkce).toBe(true);
  });

  test("sends a PKCE S256 challenge and exchanges with the matching verifier", async () => {
    const start = await startAppConnect(
      new Request(`${ORIGIN}/api/integrations/lovable/connect`),
      "lovable"
    );
    const location = new URL(start.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(
      "https://lovable.dev/oauth/authorize"
    );
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("scope")).toBe(
      "openid profile email offline workspaces:read projects:read"
    );
    const challenge = location.searchParams.get("code_challenge") ?? "";
    const cookie =
      /oauth_state_lovable=([^;]+)/.exec(
        start.headers.get("set-cookie") ?? ""
      )?.[1] ?? "";
    const verifier = decodeURIComponent(cookie).split(".")[4] ?? "";
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(pkceChallengeFor(verifier)).toBe(challenge);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      challenge
    );

    guardedFetch
      .mockResolvedValueOnce(
        json({
          access_token: "oauth-access",
          refresh_token: "oauth-refresh",
          expires_in: 3600,
        })
      )
      .mockResolvedValueOnce(json({ sub: "u1", name: "Rana" }));
    const state = location.searchParams.get("state") ?? "";
    const response = await finishAppConnect(
      new Request(
        `${ORIGIN}/api/integrations/lovable/callback?code=c1&state=${state}`,
        {
          headers: { cookie: `oauth_state_lovable=${cookie}` },
        }
      ),
      "lovable"
    );
    expect(response.headers.get("location")).toContain("lovable=success");
    const exchange = guardedFetch.mock.calls[0];
    expect(exchange[0]).toBe("https://lovable.dev/oauth/token");
    const body = new URLSearchParams(String(exchange[1].body));
    expect(body.get("code_verifier")).toBe(verifier);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(guardedFetch.mock.calls[1][0]).toBe(
      "https://lovable.dev/oauth/userinfo"
    );
    expect(saveIntegrationConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: "lovable",
        displayName: "Rana",
        tokens: expect.objectContaining({
          accessToken: "oauth-access",
          refreshToken: "oauth-refresh",
          connectedVia: "oauth",
        }),
      })
    );
  });

  test("refuses a callback whose state carries no verifier", async () => {
    const response = await finishAppConnect(
      new Request(
        `${ORIGIN}/api/integrations/lovable/callback?code=c1&state=abc`,
        {
          headers: { cookie: "oauth_state_lovable=org-a.user-a.abc.sig" },
        }
      ),
      "lovable"
    );
    expect(response.headers.get("location")).toContain("lovable=error");
    expect(guardedFetch).not.toHaveBeenCalled();
    expect(saveIntegrationConnection).not.toHaveBeenCalled();
  });
});

describe("Lovable token renewal", () => {
  test("reads the refresh token and never invents an expiry", () => {
    expect(
      lovableTokenMetadata({ refresh_token: "r", expires_in: 60 }, 0)
    ).toEqual({
      refreshToken: "r",
      expiresAt: new Date(60_000).toISOString(),
    });
    expect(lovableTokenMetadata({})).toEqual({
      refreshToken: undefined,
      expiresAt: null,
    });
  });

  test("does nothing for a pasted API key or without ZOOKA's app", async () => {
    stored({ accessToken: "lov_x", tokenType: "bearer" });
    expect(await renewLovableAccessToken("org-a", runDb)).toBeNull();
    vi.stubEnv("LOVABLE_CLIENT_SECRET", "");
    expect(await renewLovableAccessToken("org-a", runDb)).toBeNull();
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  test("swaps the refresh token for a new access token and keeps the rest", async () => {
    stored({
      accessToken: "old",
      refreshToken: "r1",
      connectedVia: "oauth",
      tokenType: "bearer",
    });
    guardedFetch.mockResolvedValueOnce(
      json({ access_token: "new", refresh_token: "r2", expires_in: 3600 })
    );
    expect(await renewLovableAccessToken("org-a", runDb)).toBe("new");
    expect(replaceTokensIfUnchanged).toHaveBeenCalledWith(
      expect.objectContaining({
        previousEncrypted: "v1.stored",
        tokens: expect.objectContaining({
          accessToken: "new",
          refreshToken: "r2",
        }),
      })
    );
  });

  test("a refused refresh reports null so the card asks to reconnect", async () => {
    stored({
      accessToken: "old",
      refreshToken: "r1",
      connectedVia: "oauth",
    });
    guardedFetch.mockResolvedValueOnce(json({ error: "invalid_grant" }, 400));
    expect(await renewLovableAccessToken("org-a", runDb)).toBeNull();
    expect(replaceTokensIfUnchanged).not.toHaveBeenCalled();
  });
});
