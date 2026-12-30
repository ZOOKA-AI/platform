import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";

// Every token-backed provider is put through the same five outcomes with the network stubbed:
// no credential, provider 401, provider 403, provider 5xx and an unreachable host. The point is
// that no provider can turn a failed or missing call into VERIFIED, and that each failure lands
// on the state the UI and the agent show.
const getConnectorSpec = vi.fn();
const getIntegrationTokens = vi.fn();
const listWorkspaceIntegrations = vi.fn();
const getOAuthAccessToken = vi.fn();

vi.mock("@/lib/integrations/connectors/registry", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/integrations/connectors/registry")
    >();
  return { ...actual, getConnectorSpec };
});
vi.mock("@/lib/integrations/connectors/execute", () => ({
  verifyConnectorConnection: vi.fn(),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleConnectionHealth: vi.fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => ({ getOAuthAccessToken }));
// #539: probes read the authenticated member's own connection bundle.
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
vi.mock("@/lib/integrations/n8n/store", () => ({ getN8nCredentials: vi.fn() }));
vi.mock("@/lib/integrations/n8n/server", () => ({
  validateN8nCredentials: vi.fn(),
}));
// Probes go through the outbound guard (#538); here it hands the call to the stubbed fetch so each
// provider's outcome mapping stays observable. The guard is covered by connector-read-boundaries.
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
}));

const { probeIntegration: probeAsActor } = await import(
  "@/lib/integrations/connectors/probe"
);
// Every probe runs as an authenticated member, as the chat and the worker do on #539.
const probeIntegration = (input: Parameters<typeof probeAsActor>[0]) =>
  probeAsActor({
    ...input,
    runDb:
      input.runDb ??
      connectorActorPhase(input.workspaceId, input.userId ?? "synthetic-user"),
  });
const { TOKEN_PROVIDERS } = await import("@/lib/integrations/token-providers");

// Providers whose stored credential is a compound value (shop + token, account id + token...).
// A bare token is an incomplete credential for them, which must fail closed without a call.
const COMPOUND = new Set(
  Object.entries(TOKEN_PROVIDERS)
    .filter(([, def]) => {
      if (typeof def.validateUrl !== "function") {
        return false;
      }
      try {
        def.validateUrl("t0k3n");
        return false;
      } catch {
        return true;
      }
    })
    .map(([id]) => id)
);
const providers = Object.keys(TOKEN_PROVIDERS).filter(
  (id) => id !== "stripe" && !COMPOUND.has(id)
);

beforeEach(() => {
  vi.clearAllMocks();
  getConnectorSpec.mockReturnValue(null);
  listWorkspaceIntegrations.mockResolvedValue([]);
  getOAuthAccessToken.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllGlobals());

function stubFetch(impl: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(impl));
}
const token = {
  accessToken: "t0k3n",
  apiKey: "t0k3n",
  token: "t0k3n",
  shop: "demo.myshopify.com",
  baseUrl: "https://example.test",
};

describe.each(providers)("probe matrix: %s", (providerId) => {
  it("reports NOT_CONNECTED with no credential and makes no call", async () => {
    getIntegrationTokens.mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await probeIntegration({ workspaceId: "ws", providerId });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("NOT_CONNECTED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a provider 401 to AUTH_EXPIRED, never VERIFIED", async () => {
    getIntegrationTokens.mockResolvedValue(token);
    stubFetch(
      async () =>
        new Response(JSON.stringify({ message: "Bad credentials" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        })
    );
    const r = await probeIntegration({ workspaceId: "ws", providerId });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("AUTH_EXPIRED");
    expect(r.httpStatus).toBe(401);
  });

  it("maps a provider 403 to PERMISSION_DENIED or AUTH_EXPIRED, never VERIFIED", async () => {
    getIntegrationTokens.mockResolvedValue(token);
    stubFetch(
      async () =>
        new Response(JSON.stringify({ message: "Forbidden" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        })
    );
    const r = await probeIntegration({ workspaceId: "ws", providerId });
    expect(r.ok).toBe(false);
    expect(["PERMISSION_DENIED", "AUTH_EXPIRED"]).toContain(r.state);
  });

  it("maps a provider 5xx to PROVIDER_UNAVAILABLE", async () => {
    getIntegrationTokens.mockResolvedValue(token);
    stubFetch(async () => new Response("upstream down", { status: 503 }));
    const r = await probeIntegration({ workspaceId: "ws", providerId });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("PROVIDER_UNAVAILABLE");
  });

  it("maps an unreachable host to PROVIDER_UNAVAILABLE", async () => {
    getIntegrationTokens.mockResolvedValue(token);
    stubFetch(async () => {
      throw new TypeError("fetch failed");
    });
    const r = await probeIntegration({ workspaceId: "ws", providerId });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("PROVIDER_UNAVAILABLE");
  });
});

describe.each([...COMPOUND])(
  "probe matrix (compound credential): %s",
  (providerId) => {
    it("reports NOT_CONNECTED with no credential", async () => {
      getIntegrationTokens.mockResolvedValue(null);
      const r = await probeIntegration({ workspaceId: "ws", providerId });
      expect(r.state).toBe("NOT_CONNECTED");
    });

    it("fails closed on an incomplete credential instead of throwing, and makes no call", async () => {
      getIntegrationTokens.mockResolvedValue({ accessToken: "t0k3n" });
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const r = await probeIntegration({ workspaceId: "ws", providerId });
      expect(r.ok).toBe(false);
      // #538 owns this branch of the probe: it reports the credential as invalid without echoing it.
      expect(r.state).toBe("INVALID_CREDENTIAL");
      expect(r.error).toContain("invalid format");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  }
);

describe("probe matrix: coverage", () => {
  it("covers every pasted-token provider", () => {
    expect(providers.length + COMPOUND.size).toBe(
      Object.keys(TOKEN_PROVIDERS).length - 1
    );
    expect(providers.length).toBeGreaterThan(5);
  });
});

describe("probe matrix: unknown provider", () => {
  it("returns no_probe instead of a green tick", async () => {
    const r = await probeIntegration({
      workspaceId: "ws",
      providerId: "made_up_provider",
    });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("no_probe");
    expect(r.state).not.toBe("VERIFIED");
  });
});
