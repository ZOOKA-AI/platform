import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ http: vi.fn(), save: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: f.http }));
vi.mock("@/lib/integrations/catalog", () => ({
  saveIntegrationConnection: f.save,
  getIntegrationTokens: f.read,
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
    organizationId: "workspace-a",
    role: "owner",
    user: { id: "a", type: "regular" },
  }),
  requireWorkspaceRole: async () => ({
    organizationId: "workspace-a",
    role: "owner",
    user: { id: "a", type: "regular" },
  }),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (fn: unknown) => fn,
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => (work: () => Promise<unknown>) => work(),
}));

import { POST } from "@/app/api/integrations/[provider]/token/route";

const token = "fixture|only-for-unit-tests";
const xml =
  '<ApiResponse Status="OK"><CommandResponse Type="namecheap.domains.getList"><DomainGetListResult/></CommandResponse></ApiResponse>';
function connect() {
  return POST(
    new Request("https://example.test/api/integrations/namecheap/token", {
      method: "POST",
      headers: { "x-displayed-organization-id": "workspace-a" },
      body: JSON.stringify({ token }),
    }),
    { params: Promise.resolve({ provider: "namecheap" }) }
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NAMECHEAP_CLIENT_IP", "203.0.113.9");
});
afterEach(() => vi.unstubAllEnvs());
test("Namecheap never saves a failed XML verification even on HTTP 200", async () => {
  f.http.mockResolvedValueOnce(
    new Response(
      '<ApiResponse Status="ERROR"><Errors><Error Number="1011100">Denied</Error></Errors></ApiResponse>'
    )
  );
  expect((await connect()).status).toBe(400);
  expect(f.save).not.toHaveBeenCalled();
});
test("Namecheap needs successful readback in the same tenant", async () => {
  f.http.mockImplementation(async () => new Response(xml));
  f.read
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ accessToken: token });
  expect((await connect()).status).toBe(500);
  const result = await connect();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    connected: true,
    encryptedRoundTrip: true,
  });
  expect(f.read).toHaveBeenCalledWith("workspace-a", "namecheap", "a");
});
