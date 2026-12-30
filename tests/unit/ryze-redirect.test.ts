import { afterEach, describe, expect, it, vi } from "vitest";
import { listGoogleAdsCustomers } from "@/lib/integrations/ryze/api";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/integrations/db-phase", () => ({
  inCurrentIntegrationScope: (work: () => Promise<unknown>) => work(),
  integrationActor: (_runDb: unknown, organizationId: string) => ({
    organizationId,
    userId: "fixture-user",
  }),
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokenBundle: async () => ({
    tokens: { accessToken: "fixture-refresh", tokenType: "bearer" },
    connectionId: "c1",
    encryptedTokens: "v1.fixture",
  }),
  markConnectionError: vi.fn(),
  updateIntegrationTokensIfUnchanged: async () => true,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Ryze redirect policy", () => {
  it.each(["token", "mcp"])(
    "stops on a rejected redirect from %s",
    async (endpoint) => {
      vi.stubEnv("RYZE_CLIENT_ID", "fixture-client");
      const request = vi.fn<typeof fetch>();
      vi.stubGlobal("fetch", request);
      if (endpoint === "mcp") {
        request.mockResolvedValueOnce(
          Response.json({ access_token: "fixture-access" })
        );
      }
      request.mockRejectedValue(new TypeError("redirect blocked"));

      const result = await listGoogleAdsCustomers("fixture-workspace");

      expect(result.ok).toBe(false);
      expect(request).toHaveBeenCalledTimes(endpoint === "token" ? 1 : 2);
      expect(request).toHaveBeenLastCalledWith(
        `https://connector.get-ryze.ai/${endpoint}`,
        expect.objectContaining({ method: "POST", redirect: "error" })
      );
    }
  );
});
