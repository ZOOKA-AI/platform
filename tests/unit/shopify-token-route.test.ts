import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { guardedFetch, saveIntegrationConnection } = vi.hoisted(() => ({
  guardedFetch: vi.fn(),
  saveIntegrationConnection: vi.fn(),
}));
const fixtureToken = "test-only-shopify-token|sample.myshopify.com";

vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch }));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: async () => ({ accessToken: fixtureToken }),
  saveIntegrationConnection,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthAccessToken: vi.fn(),
  saveOAuthConnection: vi.fn(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async () => ({ canConnectIntegrations: true }),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: "org-a",
    role: "owner",
    user: { id: "user-a", type: "regular" },
  }),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

import { POST } from "@/app/api/integrations/[provider]/token/route";

function connect(token: string) {
  return POST(
    new Request("https://zooka.example.test/api/integrations/shopify/token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-displayed-organization-id": "org-a",
      },
      body: JSON.stringify({ token }),
    }),
    { params: Promise.resolve({ provider: "shopify" }) }
  );
}

beforeEach(() => vi.resetAllMocks());

test("verifies pasted Shopify credentials using guarded GraphQL and confirms the stored round trip", async () => {
  guardedFetch.mockResolvedValueOnce(
    Response.json({
      data: {
        shop: { name: "Sample", myshopifyDomain: "sample.myshopify.com" },
      },
    })
  );
  const response = await connect(fixtureToken);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    accountName: "Sample",
    encryptedRoundTrip: true,
  });
  expect(guardedFetch).toHaveBeenCalledWith(
    "https://sample.myshopify.com/admin/api/2026-07/graphql.json",
    expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json" }),
      body: expect.stringContaining("query ZookaShop"),
    }),
    // #538: the private-network refusal is pinned per call, whatever the process env says.
    expect.objectContaining({
      env: expect.objectContaining({ COMFYUI_ALLOW_PRIVATE_NETWORK: "0" }),
    })
  );
  expect(saveIntegrationConnection).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceId: "org-a", providerId: "shopify" })
  );
});

test("does not contact an unrecognized Shopify host or save a credential", async () => {
  const response = await connect("test-only-shopify-token|sample.example.test");
  expect(response.ok).toBe(false);
  expect(guardedFetch).not.toHaveBeenCalled();
  expect(saveIntegrationConnection).not.toHaveBeenCalled();
});
