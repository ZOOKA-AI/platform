import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  deleteOAuthConnection,
  disconnectIntegration,
  getOAuthConnection,
  getWorkspaceContext,
  listWorkspaceIntegrations,
  selectRemaining,
  transaction,
} = vi.hoisted(() => ({
  deleteOAuthConnection: vi.fn(),
  disconnectIntegration: vi.fn(),
  getOAuthConnection: vi.fn(),
  getWorkspaceContext: vi.fn(),
  listWorkspaceIntegrations: vi.fn(),
  selectRemaining: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext }));
vi.mock("@/lib/db/queries", () => ({ db: { transaction } }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/integrations/catalog", () => ({
  disconnectIntegration,
  listWorkspaceIntegrations,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  deleteOAuthConnection,
  getOAuthConnection,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: vi.fn(),
}));

import { DELETE, GET } from "@/app/api/integrations/[provider]/route";

const workspace = {
  organizationId: "11afc742-37d1-4467-8cb0-4544bbcc0246",
  role: "owner",
  user: { id: "user-a", type: "regular" },
};

function call(handler: typeof GET | typeof DELETE, provider: string) {
  return handler(
    new Request(`https://app.example.test/api/integrations/${provider}`),
    {
      params: Promise.resolve({ provider }),
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  getWorkspaceContext.mockResolvedValue(workspace);
  getOAuthConnection.mockResolvedValue(null);
  listWorkspaceIntegrations.mockResolvedValue([]);
  selectRemaining.mockReturnValue({ limit: () => Promise.resolve([]) });
  const transactionHandle = {
    select: () => ({ from: () => ({ where: selectRemaining }) }),
  };
  transaction.mockImplementation((work) => work(transactionHandle));
  for (const prefix of ["FACEBOOK_LOGIN", "LINKEDIN", "X", "SHOPIFY"]) {
    vi.stubEnv(`${prefix}_CLIENT_ID`, "test-only-id");
    vi.stubEnv(`${prefix}_CLIENT_SECRET`, "test-only-secret");
  }
});

afterEach(() => vi.unstubAllEnvs());

describe("integration provider status and disconnection", () => {
  test.each(["meta", "linkedin", "x"])(
    "shows the OAuth account for %s when present",
    async (provider) => {
      getOAuthConnection.mockResolvedValue({
        accountName: "Consent account",
        connectedAt: new Date("2026-01-01"),
      });
      const response = await call(GET, provider);
      expect(await response.json()).toMatchObject({
        provider,
        configured: true,
        connected: true,
        accountName: "Consent account",
      });
      expect(getOAuthConnection).toHaveBeenCalledWith(
        workspace.organizationId,
        provider
      );
      expect(listWorkspaceIntegrations).not.toHaveBeenCalled();
    }
  );

  test("keeps a working pasted key visible without promising unconfigured OAuth", async () => {
    vi.stubEnv("LINKEDIN_CLIENT_ID", "");
    listWorkspaceIntegrations.mockResolvedValue([
      {
        providerId: "linkedin",
        status: "connected",
        displayName: "Key account",
      },
    ]);
    const response = await call(GET, "linkedin");
    expect(await response.json()).toMatchObject({
      configured: false,
      connected: true,
      accountName: "Key account",
    });
    expect(listWorkspaceIntegrations).toHaveBeenCalledWith(
      workspace.organizationId
    );
  });

  test("keeps Shopify's store selection metadata", async () => {
    const response = await call(GET, "shopify");
    expect(await response.json()).toMatchObject({
      configured: true,
      connected: false,
      oneClick: { needsShop: true },
    });
    expect(getOAuthConnection).not.toHaveBeenCalled();
  });

  test.each(["meta", "linkedin", "x"])(
    "clears both %s grants in the same workspace",
    async (provider) => {
      const response = await call(DELETE, provider);
      expect(await response.json()).toEqual({ provider, connected: false });
      expect(deleteOAuthConnection).toHaveBeenCalledWith(
        workspace.organizationId,
        provider
      );
      expect(disconnectIntegration).toHaveBeenCalledWith(
        workspace.organizationId,
        provider,
        workspace.user.id
      );
      expect(transaction).toHaveBeenCalledTimes(1);
      const { sql, params } = new PgDialect().sqlToQuery(
        selectRemaining.mock.calls[0][0]
      );
      expect(sql).toContain('"organizationId" = $1');
      expect(sql).toContain('"provider" = $2');
      expect(params).toEqual([workspace.organizationId, provider]);
    }
  );

  test("does not report success when the OAuth grant remains", async () => {
    selectRemaining.mockReturnValue({
      limit: () => Promise.resolve([{ provider: "meta" }]),
    });
    const response = await call(DELETE, "meta");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  });

  test("does not report success when the token grant remains after an update", async () => {
    listWorkspaceIntegrations.mockResolvedValue([
      { providerId: "meta", status: "expired" },
    ]);
    const response = await call(DELETE, "meta");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  });

  test("does not report success when clearing a pasted grant fails", async () => {
    disconnectIntegration.mockRejectedValue(
      new Error("connection unavailable")
    );
    const response = await call(DELETE, "meta");
    expect(response.status).toBe(503);
    expect(selectRemaining).not.toHaveBeenCalled();
  });

  test("requires an administrator before changing either store", async () => {
    getWorkspaceContext.mockResolvedValue({ ...workspace, role: "member" });
    const response = await call(DELETE, "meta");
    expect(response.status).toBe(403);
    expect(deleteOAuthConnection).not.toHaveBeenCalled();
    expect(disconnectIntegration).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});
