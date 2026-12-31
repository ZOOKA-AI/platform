import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  auth,
  getWorkspaceForUser,
  runInTenantPhase,
  guardedFetch,
  saveIntegrationConnection,
} = vi.hoisted(() => ({
  auth: vi.fn(),
  getWorkspaceForUser: vi.fn(),
  runInTenantPhase: vi.fn(),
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
// Exercise the route's real workspace role resolver and authenticated actor.
vi.mock("@/app/(auth)/auth", () => ({ auth }));
vi.mock("@/lib/db/queries", () => ({ getWorkspaceForUser }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase }));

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

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ user: { id: "user-a", type: "regular" } });
  getWorkspaceForUser.mockResolvedValue({ id: "org-a", role: "owner" });
  runInTenantPhase.mockImplementation(async (_actor, work) => work());
});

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
    expect.objectContaining({
      workspaceId: "org-a",
      userId: "user-a",
      providerId: "shopify",
    })
  );
});

test("does not contact an unrecognized Shopify host or save a credential", async () => {
  const response = await connect("test-only-shopify-token|sample.example.test");
  expect(response.status).toBe(400);
  expect(guardedFetch).not.toHaveBeenCalled();
  expect(saveIntegrationConnection).not.toHaveBeenCalled();
});

test("invalid membership is refused before contacting Shopify or storing any credential", async () => {
  getWorkspaceForUser.mockResolvedValue({ id: "org-a", role: "unknown" });
  const response = await connect(fixtureToken);
  expect(response.status).toBe(401);
  expect(runInTenantPhase).not.toHaveBeenCalled();
  expect(guardedFetch).not.toHaveBeenCalled();
  expect(saveIntegrationConnection).not.toHaveBeenCalled();
});
