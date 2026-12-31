import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
} from "@/lib/integrations/google-drive/token-response";
import { connectorActorPhase } from "../support/connector-actor";

const getConnectorSpec = vi.fn();
const verifyConnectorConnection = vi.fn();
const getGoogleConnectionHealth = vi.fn();
const getGoogleDriveAccessToken = vi.fn();
const getOAuthAccessToken = vi.fn();
const getIntegrationTokens = vi.fn();
const listWorkspaceIntegrations = vi.fn();
const getN8nCredentials = vi.fn();
const validateN8nCredentials = vi.fn();

vi.mock("@/lib/integrations/connectors/registry", async (importOriginal) => {
  // Keep the real spec table: token-specs.ts builds from it at import time.
  const actual =
    await importOriginal<
      typeof import("@/lib/integrations/connectors/registry")
    >();
  return { ...actual, getConnectorSpec };
});
vi.mock("@/lib/integrations/connectors/execute", () => ({
  verifyConnectorConnection,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleConnectionHealth,
  getGoogleDriveAccessToken,
}));
vi.mock("@/lib/integrations/github/token-refresh", () => ({
  getFreshGitHubOAuthToken: async () => null,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({ getOAuthAccessToken }));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens,
  listWorkspaceIntegrations,
  getIntegrationTokenBundle: async (...args: unknown[]) => {
    const tokens = await getIntegrationTokens(...args);
    return tokens
      ? {
          tokens,
          connectionId: "synthetic-connection",
          encryptedTokens: "synthetic-ciphertext",
        }
      : null;
  },
}));
vi.mock("@/lib/integrations/n8n/store", () => ({ getN8nCredentials }));
vi.mock("@/lib/integrations/n8n/server", () => ({ validateN8nCredentials }));

const { probeIntegration: probeAsActor } = await import(
  "@/lib/integrations/connectors/probe"
);
const probeIntegration = (input: Parameters<typeof probeAsActor>[0]) =>
  probeAsActor({
    ...input,
    runDb:
      input.runDb ??
      connectorActorPhase(input.workspaceId, input.userId ?? "synthetic-user"),
  });

beforeEach(() => {
  vi.clearAllMocks();
  getConnectorSpec.mockReturnValue(null);
  listWorkspaceIntegrations.mockResolvedValue([]);
});

describe("integration probe", () => {
  it("tests the X OAuth grant before the pasted-key connector when both can be used", async () => {
    getConnectorSpec.mockReturnValue({ providerId: "x" });
    getOAuthAccessToken.mockResolvedValue("local-test-oauth-grant");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ data: { id: "test-account", name: "OAuth account" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await probeIntegration({
        workspaceId: "ws",
        providerId: "x",
      });

      expect(result).toMatchObject({
        ok: true,
        account: "OAuth account",
        detail: { credentialSource: "oauth" },
      });
      expect(getOAuthAccessToken).toHaveBeenCalledWith(
        "ws",
        "x",
        "synthetic-user"
      );
      expect(verifyConnectorConnection).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps existing X pasted keys on the metered connector", async () => {
    getConnectorSpec.mockReturnValue({ providerId: "x" });
    getOAuthAccessToken.mockResolvedValue(null);
    verifyConnectorConnection.mockResolvedValue({
      ok: true,
      summary: { accountName: "Key account" },
      status: 200,
    });

    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "x",
    });

    expect(result).toMatchObject({ ok: true, account: "Key account" });
    expect(verifyConnectorConnection).toHaveBeenCalledWith({
      workspaceId: "ws",
      providerId: "x",
      userId: "synthetic-user",
      signal: expect.any(AbortSignal),
      runDb: expect.any(Function),
    });
  });

  it("tests the credential the card shows when the OAuth store holds none", async () => {
    // LinkedIn keeps a pasted token in the workspace store; the OAuth store is empty.
    // The card said "connected" while this check said "not connected", about the same
    // workspace and the same account.
    getOAuthAccessToken.mockResolvedValue(null);
    getIntegrationTokens.mockResolvedValue({
      accessToken: "workspace-member-token",
    });
    const fetchMock = vi.fn(
      async (_url: string) =>
        new Response(JSON.stringify({ sub: "member-1", name: "Helmy Ali" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "linkedin",
    });

    expect(result.ok).toBe(true);
    expect(result.account).toBe("Helmy Ali");
    expect(result.detail.credentialSource).toBe("workspace");
    expect(String(fetchMock.mock.calls[0][0])).toContain("api.linkedin.com");
    vi.unstubAllGlobals();
  });

  it("separates a verified Vercel workspace token from unavailable one-click consent", async () => {
    vi.stubEnv("VERCEL_CLIENT_ID", "");
    getOAuthAccessToken.mockResolvedValue(null);
    getIntegrationTokens.mockResolvedValue({
      accessToken: "synthetic-workspace-token",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ user: { id: "v", username: "QA" } }))
    );
    try {
      const result = await probeIntegration({
        workspaceId: "ws",
        providerId: "vercel",
      });
      expect(result).toMatchObject({
        ok: true,
        account: "QA",
        detail: { credentialSource: "workspace", oneClickAvailable: false },
      });
      expect(JSON.stringify(result)).not.toContain("synthetic-workspace-token");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("still reports a provider with neither credential as not connected", async () => {
    getOAuthAccessToken.mockResolvedValue(null);
    getIntegrationTokens.mockResolvedValue(null);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "vercel",
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("not_connected");
  });

  it("reports a provider with no read path as no_probe instead of a success", async () => {
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "plaid",
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("no_probe");
  });

  it("measures a workspace's own Stripe key, not the platform account", async () => {
    getIntegrationTokens.mockResolvedValue({ accessToken: "rk_live_tenant" });
    const fetchMock = vi.fn(
      async (_url: string) =>
        new Response(
          JSON.stringify({
            id: "acct_tenant",
            settings: { dashboard: { display_name: "Tenant Co" } },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "stripe",
    });
    expect(result.ok).toBe(true);
    expect(result.account).toBe("Tenant Co");
    expect(result.detail.credential).toBeUndefined();
    expect(String(fetchMock.mock.calls[0][0])).toContain("api.stripe.com");
    vi.unstubAllGlobals();
  });

  it("never shows a workspace without its own Stripe key as verified, or reveals the platform account", async () => {
    getIntegrationTokens.mockResolvedValue(null);
    process.env.STRIPE_SECRET_KEY = "sk_test_platform";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "stripe",
    });
    expect(result.ok).toBe(false);
    expect(result.state).toBe("NOT_CONNECTED");
    expect(result.account).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("labels the platform Stripe account for an operator who asks for it", async () => {
    getIntegrationTokens.mockResolvedValue(null);
    process.env.STRIPE_SECRET_KEY = "sk_test_platform";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ id: "acct_platform", charges_enabled: true }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            }
          )
      )
    );
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "stripe",
      allowPlatform: true,
    });
    expect(result.ok).toBe(true);
    // The caller can tell the tenant's account from the platform's.
    expect(result.detail.credential).toBe("platform");
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("probes Supabase with the workspace token and reads the project count", async () => {
    getIntegrationTokens.mockResolvedValue({ accessToken: "sbp_tenant" });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              { id: "ref1", region: "eu-central-1" },
              { id: "ref2" },
            ]),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            }
          )
      )
    );
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "supabase",
    });
    expect(result.ok).toBe(true);
    expect(result.account).toBe("Supabase (2 projects)");
    vi.unstubAllGlobals();
  });

  it("refuses to claim a connection when nothing is stored", async () => {
    getIntegrationTokens.mockResolvedValue(null);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "instagram",
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("not_connected");
  });

  it("names the account the provider itself returned", async () => {
    getIntegrationTokens.mockResolvedValue({ accessToken: "ig-token" });
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: "Royal Page",
            instagram_business_account: {
              id: "178",
              username: "royal_cleaning_uae",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "instagram",
    });
    expect(result.ok).toBe(true);
    // The definition names the business handle, which is the identity a human recognises.
    expect(result.account).toBe("@royal_cleaning_uae");
    expect(fetchMock).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("turns a rejected credential into unauthorized, not a silent pass", async () => {
    getIntegrationTokens.mockResolvedValue({ accessToken: "dead" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 }))
    );
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "instagram",
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("unauthorized");
    vi.unstubAllGlobals();
  });

  it("verifies a declarative connector through the executor, not a bespoke path", async () => {
    getConnectorSpec.mockReturnValue({ providerId: "slack" });
    verifyConnectorConnection.mockResolvedValue({
      ok: true,
      providerId: "slack",
      operationId: "verify",
      status: 200,
      summary: { accountName: "Zooka Workspace" },
      count: null,
    });
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "slack",
    });
    expect(result.ok).toBe(true);
    expect(result.account).toBe("Zooka Workspace");
    expect(verifyConnectorConnection).toHaveBeenCalledWith({
      workspaceId: "ws",
      providerId: "slack",
      userId: "synthetic-user",
      signal: expect.any(AbortSignal),
      runDb: expect.any(Function),
    });
  });

  it("finishes a stalled declarative check at its own deadline, even when the dependency ignores cancellation", async () => {
    vi.useFakeTimers();
    getConnectorSpec.mockReturnValue({ providerId: "slack" });
    let finish: ((value: unknown) => void) | undefined;
    verifyConnectorConnection.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    let outcome: Awaited<ReturnType<typeof probeIntegration>> | undefined;
    const pending = probeIntegration({
      workspaceId: "ws",
      providerId: "slack",
    }).then((value) => {
      outcome = value;
    });
    try {
      await vi.advanceTimersByTimeAsync(8001);
      expect(outcome).toMatchObject({
        ok: false,
        code: "timeout",
        state: "PROVIDER_UNAVAILABLE",
      });
      finish?.({
        ok: true,
        status: 200,
        summary: { accountName: "Late answer" },
      });
      await pending;
      expect(outcome?.ok).toBe(false);
    } finally {
      finish?.({ ok: false, code: "network_error", error: "cancelled" });
      vi.useRealTimers();
    }
  });

  it("reports an invalid stored credential format as a correction required, not a network failure", async () => {
    getConnectorSpec.mockReturnValue({ providerId: "whatsapp" });
    verifyConnectorConnection.mockResolvedValue({
      ok: false,
      providerId: "whatsapp",
      operationId: null,
      code: "invalid_credentials",
      error:
        "Reconnect using PHONE_NUMBER_ID|TOKEN, optionally followed by |WABA_ID.",
    });
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "whatsapp",
    });
    expect(result).toMatchObject({
      ok: false,
      code: "invalid_credentials",
      state: "INVALID_CREDENTIAL",
      httpStatus: null,
      account: null,
    });
  });

  // Google is VERIFIED only after Google answers a live read for that product.
  it("google: a live read that answers is VERIFIED, with the account Google reports", async () => {
    getGoogleDriveAccessToken.mockResolvedValue("live-token");
    const fetchMock = vi.fn(
      async (_url: string) =>
        new Response(JSON.stringify({ emailAddress: "owner@example.com" }), {
          status: 200,
        })
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "gmail",
    });
    expect(result.state).toBe("VERIFIED");
    expect(result.account).toBe("owner@example.com");
    expect(result.httpStatus).toBe(200);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      "gmail/v1/users/me/profile"
    );
    vi.unstubAllGlobals();
  });

  it("google: a refused token is unauthorized (401), a missing scope is denied (403)", async () => {
    getGoogleDriveAccessToken.mockResolvedValue("dead-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 }))
    );
    const expired = await probeIntegration({
      workspaceId: "ws",
      providerId: "google_drive",
    });
    expect(expired.ok).toBe(false);
    expect(expired.code).toBe("unauthorized");
    expect(expired.httpStatus).toBe(401);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 403 }))
    );
    const denied = await probeIntegration({
      workspaceId: "ws",
      providerId: "google_calendar",
    });
    expect(denied.httpStatus).toBe(403);
    expect(denied.state).toBe("PERMISSION_DENIED");
    vi.unstubAllGlobals();
  });

  it("google calendar: probes the events endpoint that calendar.events covers, not calendarList", async () => {
    getGoogleDriveAccessToken.mockResolvedValue("live-token");
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ summary: "owner@example.com" }), {
          status: 200,
        })
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "google_calendar",
    });
    const calledUrl = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(calledUrl).toContain("/calendar/v3/calendars/primary/events");
    expect(calledUrl).not.toContain("calendarList");
    expect(result.state).toBe("VERIFIED");
    expect(result.account).toBe("owner@example.com");
    vi.unstubAllGlobals();
  });

  it("google 403: reports Google's own reason (disabled API vs missing scope)", async () => {
    getGoogleDriveAccessToken.mockResolvedValue("live-token");
    const disabled = {
      error: {
        status: "PERMISSION_DENIED",
        details: [{ reason: "SERVICE_DISABLED" }],
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(disabled), { status: 403 }))
    );
    const off = await probeIntegration({
      workspaceId: "ws",
      providerId: "google_calendar",
    });
    expect(off.state).toBe("PERMISSION_DENIED");
    expect(off.error).toContain("SERVICE_DISABLED");
    expect(off.error).toContain("Google Cloud Console");
    const scope = {
      error: { errors: [{ reason: "insufficientPermissions" }] },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(scope), { status: 403 }))
    );
    const missing = await probeIntegration({
      workspaceId: "ws",
      providerId: "google_calendar",
    });
    expect(missing.error).toContain("scope not granted");
    vi.unstubAllGlobals();
  });

  it.each([
    ["gmail", GOOGLE_GMAIL_SCOPE],
    ["google_drive", GOOGLE_DRIVE_SCOPE],
    ["google_calendar", GOOGLE_CALENDAR_SCOPE],
  ])(
    "requires the matching read permission before verifying %s",
    async (providerId, scope) => {
      getGoogleDriveAccessToken.mockResolvedValueOnce(null);
      const read = vi.fn();
      vi.stubGlobal("fetch", read);
      try {
        const result = await probeIntegration({
          workspaceId: "ws",
          providerId,
        });
        expect(getGoogleDriveAccessToken).toHaveBeenCalledWith(
          "ws",
          expect.any(Function),
          scope
        );
        expect(result).toMatchObject({
          ok: false,
          code: "not_connected",
          httpStatus: null,
        });
        expect(read).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it("google: no credential anywhere is not connected, without calling Google", async () => {
    getGoogleDriveAccessToken.mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeIntegration({
      workspaceId: "ws",
      providerId: "google_drive",
    });
    expect(result.code).toBe("not_connected");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
