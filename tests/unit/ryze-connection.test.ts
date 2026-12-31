import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";

const mocks = vi.hoisted(() => ({
  getConnectorSpec: vi.fn(),
  getIntegrationTokens: vi.fn(),
  saveIntegrationConnection: vi.fn(),
  updateIntegrationTokensIfUnchanged: vi.fn(),
  getWorkspaceContext: vi.fn(),
  getWorkspaceEntitlements: vi.fn(),
  renewProviderToken: vi.fn(),
}));

vi.mock("@/lib/integrations/connectors/registry", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/integrations/connectors/registry")
  >()),
  getConnectorSpec: mocks.getConnectorSpec,
}));
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: mocks.getIntegrationTokens,
  getIntegrationTokenBundle: async (...args: unknown[]) => {
    const tokens = await mocks.getIntegrationTokens(...args);
    return tokens
      ? {
          tokens,
          connectionId: "synthetic-connection",
          encryptedTokens: "synthetic-ciphertext",
        }
      : null;
  },
  updateIntegrationTokensIfUnchanged: mocks.updateIntegrationTokensIfUnchanged,
  saveIntegrationConnection: mocks.saveIntegrationConnection,
  listWorkspaceIntegrations: vi.fn(async () => []),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: mocks.getWorkspaceContext,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.getWorkspaceEntitlements,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/integrations/connectors/token-refresh", () => ({
  renewProviderToken: mocks.renewProviderToken,
}));
vi.mock("@/lib/integrations/connectors/execute", () => ({
  verifyConnectorConnection: vi.fn(),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveAccessToken: vi.fn(),
}));
vi.mock("@/lib/integrations/github/token-refresh", () => ({
  getFreshGitHubOAuthToken: vi.fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthAccessToken: vi.fn(),
  saveOAuthConnection: vi.fn(),
}));
vi.mock("@/lib/integrations/n8n/store", () => ({ getN8nCredentials: vi.fn() }));
vi.mock("@/lib/integrations/n8n/server", () => ({
  validateN8nCredentials: vi.fn(),
}));
vi.mock("@/lib/integrations/ryze/api", () => ({
  listGoogleAdsCustomers: vi.fn(),
}));
// #538 sends every provider check through the outbound guard. The guard itself is covered by its
// own suites; here it hands the request to the stubbed fetch so the Ryze rules stay observable.
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
}));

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
const { POST } = await import("@/app/api/integrations/[provider]/token/route");

// Synthetic fixtures only: every provider request and storage operation is mocked.
const original = "qa-refresh-original-000000000000";
const rotated = "qa-refresh-rotated-0000000000000";
const access = "qa-short-lived-access-0000000000";
const workspaceId = "qa-ryze-workspace-a";
const fetchMock = vi.fn<typeof fetch>();

function probe() {
  return probeIntegration({ workspaceId, providerId: "ryze" });
}

function connect(provider = "ryze") {
  return POST(
    new Request(`https://app.example.test/api/integrations/${provider}/token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-displayed-organization-id": workspaceId,
      },
      body: JSON.stringify({
        token: original,
        workspaceId: "untrusted-other-workspace",
      }),
    }),
    { params: Promise.resolve({ provider }) }
  );
}

function expectNoCredentials(payload: unknown) {
  const serialized = JSON.stringify(payload);
  for (const credential of [original, rotated, access]) {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    expect(serialized).not.toContain(credential);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("RYZE_CLIENT_ID", "qa-ryze-client");
  vi.stubGlobal("fetch", fetchMock);
  mocks.getConnectorSpec.mockReturnValue(null);
  mocks.getIntegrationTokens.mockResolvedValue({
    accessToken: original,
    tokenType: "bearer",
  });
  mocks.getWorkspaceContext.mockResolvedValue({
    organizationId: workspaceId,
    role: "owner",
    user: { id: "qa-user", type: "regular" },
  });
  mocks.getWorkspaceEntitlements.mockResolvedValue({
    canConnectIntegrations: true,
  });
  mocks.renewProviderToken.mockResolvedValue(null);
  mocks.updateIntegrationTokensIfUnchanged.mockImplementation(async (input) => {
    mocks.getIntegrationTokens.mockResolvedValue(input.tokens);
    return true;
  });
  mocks.saveIntegrationConnection.mockImplementation(async (input) => {
    mocks.getIntegrationTokens.mockResolvedValue(input.tokens);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Ryze connection checks", () => {
  it("sends the required form instead of an empty POST, with cancellation and no cache", async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      const valid =
        new Headers(init?.headers).get("content-type") ===
          "application/x-www-form-urlencoded" &&
        form.get("grant_type") === "refresh_token" &&
        form.get("refresh_token") === original &&
        form.get("client_id") === "qa-ryze-client";
      return Response.json(
        valid ? { access_token: access } : { error: "invalid_request" },
        { status: valid ? 200 : 400 }
      );
    });

    expect(await probe()).toMatchObject({ ok: true, state: "VERIFIED" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://connector.get-ryze.ai/token",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      })
    );
    expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
  });

  it("retains a rotated refresh token for the next probe in the same workspace", async () => {
    let expected = original;
    fetchMock.mockImplementation(async (_url, init) => {
      const incoming = new URLSearchParams(String(init?.body ?? "")).get(
        "refresh_token"
      );
      if (incoming !== expected) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      expected = rotated;
      return Response.json({ access_token: access, refresh_token: rotated });
    });

    const first = await probe();
    expect(first).toMatchObject({ ok: true, state: "VERIFIED" });
    expect(mocks.saveIntegrationConnection).toHaveBeenCalledOnce();
    expect(mocks.saveIntegrationConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        providerId: "ryze",
        userId: "synthetic-user",
        tokens: { accessToken: rotated, tokenType: "bearer" },
      })
    );
    const second = await probe();
    expect(second).toMatchObject({ ok: true, state: "VERIFIED" });
    expect(mocks.saveIntegrationConnection).toHaveBeenCalledOnce();
    expectNoCredentials([first, second]);
  });

  it.each([{}, { access_token: "" }, { access_token: "   " }])(
    "rejects a successful HTTP response without usable access: %j",
    async (payload) => {
      fetchMock.mockResolvedValue(
        Response.json({ ...payload, refresh_token: rotated })
      );
      const result = await probe();
      expect(result).toMatchObject({
        ok: false,
        code: "provider_error",
        httpStatus: 200,
      });
      expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
      expectNoCredentials(result);
    }
  );

  it("does not report verified if saving the rotated token fails", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ access_token: access, refresh_token: rotated })
    );
    mocks.saveIntegrationConnection.mockRejectedValue(
      new Error(`storage fixture ${rotated}`)
    );
    const result = await probe();
    expect(result).toMatchObject({ ok: false, code: "provider_error" });
    expectNoCredentials(result);
  });

  it.each(["invalid_grant", "invalid_token"])(
    "classifies explicit OAuth %s as expired without exposing the body",
    async (error) => {
      fetchMock.mockResolvedValue(
        Response.json({ error, error_description: original }, { status: 400 })
      );
      const result = await probe();
      expect(result).toMatchObject({
        ok: false,
        code: "unauthorized",
        state: "AUTH_EXPIRED",
        httpStatus: 400,
      });
      expectNoCredentials(result);
    }
  );

  it.each(["invalid_request", "invalid_client", "temporarily_unavailable"])(
    "does not guess that an HTTP 400 %s is a bad user credential",
    async (error) => {
      fetchMock.mockResolvedValue(
        Response.json({ error, error_description: original }, { status: 400 })
      );
      expect(await probe()).toMatchObject({
        ok: false,
        code: "provider_error",
        state: "TOOL_EXECUTION_FAILED",
        httpStatus: 400,
      });
      expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
    }
  );

  it("isolates network error messages from the public result", async () => {
    fetchMock.mockRejectedValue(new Error(`transport fixture ${original}`));
    const result = await probe();
    expect(result).toMatchObject({
      ok: false,
      code: "network_error",
      httpStatus: null,
    });
    expectNoCredentials(result);
  });

  it("still aborts a stalled provider at the existing timeout", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error(`aborted fixture ${original}`))
          );
        })
    );
    const pending = probe();
    await vi.advanceTimersByTimeAsync(8000);
    const result = await pending;
    expect(result).toMatchObject({
      ok: false,
      code: "timeout",
      httpStatus: null,
    });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expectNoCredentials(result);
    expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
  });

  it("leaves GET token providers unchanged", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ domains: [{ domain: "example.test" }] })
    );
    const result = await probeIntegration({
      workspaceId,
      providerId: "improvmx",
    });
    expect(result).toMatchObject({
      ok: true,
      account: "example.test email routing",
    });
    const init = fetchMock.mock.calls[0][1];
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has("content-type")).toBe(false);
    expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
  });
});

describe("Ryze initial connection", () => {
  it("saves the rotated credential through the encrypted store, with metadata-only output", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ access_token: access, refresh_token: rotated })
    );
    const response = await connect();
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(mocks.saveIntegrationConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        providerId: "ryze",
        connectedBy: "qa-user",
        tokens: { accessToken: rotated, tokenType: "bearer" },
      })
    );
    expect(result).toMatchObject({
      connected: true,
      encryptedRoundTrip: true,
      accountName: "Ryze Ads",
    });
    expectNoCredentials(result);
    const init = fetchMock.mock.calls[0][1];
    expect(new URLSearchParams(String(init?.body)).get("refresh_token")).toBe(
      original
    );
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps the original refresh token when the provider does not rotate it", async () => {
    fetchMock.mockResolvedValue(Response.json({ access_token: access }));
    const response = await connect();
    expect(response.status).toBe(200);
    expect(mocks.saveIntegrationConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        tokens: { accessToken: original, tokenType: "bearer" },
      })
    );
    expectNoCredentials(await response.json());
  });

  it("rejects HTTP 200 without access and never saves its returned refresh token", async () => {
    fetchMock.mockResolvedValue(Response.json({ refresh_token: rotated }));
    const response = await connect();
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "token_rejected" });
    expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
  });

  it.each(["invalid_grant", "invalid_token", "invalid_client"])(
    "handles OAuth %s without returning raw provider errors",
    async (error) => {
      fetchMock.mockResolvedValue(
        Response.json({ error, error_description: original }, { status: 400 })
      );
      const response = await connect();
      expect(response.status).toBe(error === "invalid_client" ? 502 : 400);
      expectNoCredentials(await response.json());
      expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
    }
  );

  it("does not expose storage failure messages or claim a saved connection", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ access_token: access, refresh_token: rotated })
    );
    mocks.saveIntegrationConnection.mockRejectedValue(
      new Error(`storage fixture ${rotated}`)
    );
    const response = await connect();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "storage_failed" });
  });

  it("refuses success when the encrypted read-back still holds the stale token", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ access_token: access, refresh_token: rotated })
    );
    mocks.saveIntegrationConnection.mockResolvedValue(undefined);
    const response = await connect();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "storage_failed" });
  });

  it("refuses a session declined by the role helper before contacting Ryze", async () => {
    mocks.getWorkspaceContext.mockResolvedValue(null);
    expect((await connect()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.saveIntegrationConnection).not.toHaveBeenCalled();
  });
});
