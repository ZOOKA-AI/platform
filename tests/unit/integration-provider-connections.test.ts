import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  deleteOAuthConnection,
  disconnectIntegration,
  getOAuthConnection,
  hasIntegrationAccessToken,
  getWorkspaceContext,
  listWorkspaceIntegrations,
  requireWorkspaceRole,
  runInTenantPhase,
} = vi.hoisted(() => ({
  deleteOAuthConnection: vi.fn(),
  disconnectIntegration: vi.fn(),
  getOAuthConnection: vi.fn(),
  hasIntegrationAccessToken: vi.fn(),
  getWorkspaceContext: vi.fn(),
  listWorkspaceIntegrations: vi.fn(),
  requireWorkspaceRole: vi.fn(),
  runInTenantPhase: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({ requireWorkspaceRole }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase }));
vi.mock("@/lib/integrations/catalog", () => ({
  disconnectIntegration,
  hasIntegrationAccessToken,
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
  role: "member",
  user: { id: "user-a", type: "regular" },
};

function call(handler: typeof GET | typeof DELETE, provider: string) {
  return handler(
    new Request(`https://app.example.test/api/integrations/${provider}`, {
      headers: { "x-displayed-organization-id": workspace.organizationId },
    }),
    {
      params: Promise.resolve({ provider }),
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  requireWorkspaceRole.mockResolvedValue(workspace);
  getOAuthConnection.mockResolvedValue(null);
  listWorkspaceIntegrations.mockResolvedValue([]);
  deleteOAuthConnection.mockResolvedValue(true);
  disconnectIntegration.mockResolvedValue(true);
  runInTenantPhase.mockImplementation((_actor, work) => work());
  for (const prefix of ["FACEBOOK_LOGIN", "LINKEDIN", "X", "SHOPIFY"]) {
    vi.stubEnv(`${prefix}_CLIENT_ID`, "test-only-id");
    vi.stubEnv(`${prefix}_CLIENT_SECRET`, "test-only-secret");
  }
});

afterEach(() => vi.unstubAllEnvs());

describe("personal integration provider status and disconnection", () => {
  test.each(["meta", "linkedin", "x"])(
    "shows the caller's OAuth account for %s when present",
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
        provider,
        workspace.user.id
      );
      expect(listWorkspaceIntegrations).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(runInTenantPhase).toHaveBeenCalledWith(
        { organizationId: workspace.organizationId, userId: workspace.user.id },
        expect.any(Function)
      );
    }
  );

  test("keeps a working personal key visible without promising unconfigured OAuth", async () => {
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
      workspace.organizationId,
      workspace.user.id
    );
  });

  test("shows the same Vercel workspace key as the probe when one-click is unavailable", async () => {
    vi.stubEnv("VERCEL_CLIENT_ID", "");
    listWorkspaceIntegrations.mockResolvedValue([
      {
        providerId: "vercel",
        status: "connected",
        displayName: "Preview team",
      },
    ]);
    hasIntegrationAccessToken.mockResolvedValue(true);
    expect(await (await call(GET, "vercel")).json()).toMatchObject({
      configured: false,
      connected: true,
      accountName: "Preview team",
      credentialSource: "workspace",
    });
    expect(hasIntegrationAccessToken).toHaveBeenCalledWith(
      workspace.organizationId,
      "vercel",
      workspace.user.id
    );
    hasIntegrationAccessToken.mockResolvedValue(false);
    expect(await (await call(GET, "vercel")).json()).toMatchObject({
      connected: false,
    });
    getOAuthConnection.mockResolvedValue({ accountName: "OAuth account" });
    const oauth = await (await call(GET, "vercel")).json();
    expect(oauth).toMatchObject({
      connected: true,
      accountName: "OAuth account",
    });
    expect(oauth.credentialSource).toBeUndefined();
  });

  test("disconnects only the Vercel workspace key selected by the owner", async () => {
    listWorkspaceIntegrations.mockResolvedValue([
      { providerId: "vercel", status: "connected" },
    ]);
    const response = await DELETE(
      new Request(
        "https://app.example.test/api/integrations/vercel?credential=workspace",
        {
          method: "DELETE",
          headers: { "x-displayed-organization-id": workspace.organizationId },
        }
      ),
      { params: Promise.resolve({ provider: "vercel" }) }
    );
    expect(response.ok).toBe(true);
    expect(disconnectIntegration).toHaveBeenCalledWith(
      workspace.organizationId,
      "vercel",
      workspace.user.id
    );
    expect(deleteOAuthConnection).not.toHaveBeenCalled();
  });

  test("never clears a hidden Vercel key or a grant that changed in another tab", async () => {
    const disconnect = () =>
      DELETE(
        new Request(
          "https://app.example.test/api/integrations/vercel?credential=workspace",
          {
            method: "DELETE",
            headers: {
              "x-displayed-organization-id": workspace.organizationId,
            },
          }
        ),
        { params: Promise.resolve({ provider: "vercel" }) }
      );
    expect((await disconnect()).status).toBe(409);
    listWorkspaceIntegrations.mockResolvedValue([
      { providerId: "vercel", status: "connected" },
    ]);
    getOAuthConnection.mockResolvedValue({ accountName: "New OAuth account" });
    expect((await disconnect()).status).toBe(409);
    expect(disconnectIntegration).not.toHaveBeenCalled();
    expect(deleteOAuthConnection).not.toHaveBeenCalled();
  });

  test("keeps an invalid WhatsApp key disconnected on the advanced card", async () => {
    listWorkspaceIntegrations.mockResolvedValue([
      {
        providerId: "whatsapp",
        status: "error",
        lastError: "invalid_credentials",
      },
    ]);
    expect(await (await call(GET, "whatsapp")).json()).toMatchObject({
      connected: false,
      lastError: "invalid_credentials",
    });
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
    "lets a regular member revoke only their own %s grants",
    async (provider) => {
      const response = await call(DELETE, provider);
      expect(await response.json()).toEqual({ provider, connected: false });
      expect(deleteOAuthConnection).toHaveBeenCalledWith(
        workspace.organizationId,
        provider,
        workspace.user.id
      );
      expect(disconnectIntegration).toHaveBeenCalledWith(
        workspace.organizationId,
        provider,
        workspace.user.id
      );
      expect(requireWorkspaceRole).toHaveBeenCalledWith("member");
      expect(runInTenantPhase).toHaveBeenCalledTimes(1);
      expect(runInTenantPhase).toHaveBeenCalledWith(
        { organizationId: workspace.organizationId, userId: workspace.user.id },
        expect.any(Function)
      );
    }
  );

  test("does not report success when the OAuth grant remains", async () => {
    deleteOAuthConnection.mockResolvedValue(false);
    const response = await call(DELETE, "meta");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
    expect(disconnectIntegration).not.toHaveBeenCalled();
  });

  test("does not report success when the personal token grant remains", async () => {
    disconnectIntegration.mockResolvedValue(false);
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
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  });

  test("does not report success or expose storage errors when OAuth revocation fails", async () => {
    deleteOAuthConnection.mockRejectedValue(
      new Error("synthetic-private-storage-value")
    );
    const response = await call(DELETE, "meta");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
    expect(disconnectIntegration).not.toHaveBeenCalled();
  });

  test.each([
    ["no authenticated membership", null],
    [
      "a guest identity",
      { ...workspace, user: { ...workspace.user, type: "guest" } },
    ],
  ])(
    "rejects %s before reading or changing credentials",
    async (_label, context) => {
      requireWorkspaceRole.mockResolvedValue(context);
      for (const handler of [GET, DELETE]) {
        const response = await call(handler, "meta");
        expect(response.status).toBe(401);
      }
      expect(getOAuthConnection).not.toHaveBeenCalled();
      expect(listWorkspaceIntegrations).not.toHaveBeenCalled();
      expect(deleteOAuthConnection).not.toHaveBeenCalled();
      expect(disconnectIntegration).not.toHaveBeenCalled();
      expect(runInTenantPhase).not.toHaveBeenCalled();
    }
  );

  test("rebinds status and revocation to the signed-in member after an account switch", async () => {
    const secondMember = {
      ...workspace,
      user: { id: "user-b", type: "regular" },
    };
    requireWorkspaceRole.mockResolvedValue(secondMember);
    await call(GET, "meta");
    await call(DELETE, "meta");
    expect(getOAuthConnection).toHaveBeenCalledWith(
      workspace.organizationId,
      "meta",
      "user-b"
    );
    expect(listWorkspaceIntegrations).toHaveBeenCalledWith(
      workspace.organizationId,
      "user-b"
    );
    expect(deleteOAuthConnection).toHaveBeenCalledWith(
      workspace.organizationId,
      "meta",
      "user-b"
    );
    expect(disconnectIntegration).toHaveBeenCalledWith(
      workspace.organizationId,
      "meta",
      "user-b"
    );
    for (const callNumber of [1, 2]) {
      expect(runInTenantPhase).toHaveBeenNthCalledWith(
        callNumber,
        { organizationId: workspace.organizationId, userId: "user-b" },
        expect.any(Function)
      );
    }
  });
});

test("wrong or missing displayed workspace refuses disconnect without changing either store", async () => {
  for (const displayed of [undefined, "workspace-b"]) {
    const headers = new Headers();
    if (displayed) {
      headers.set("x-displayed-organization-id", displayed);
    }
    const result = await DELETE(
      new Request("https://app.example.test/api/integrations/vercel", {
        method: "DELETE",
        headers,
      }),
      { params: Promise.resolve({ provider: "vercel" }) }
    );
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({
      error: "workspace_selection_changed",
    });
  }
  expect(disconnectIntegration).not.toHaveBeenCalled();
  expect(deleteOAuthConnection).not.toHaveBeenCalled();
  expect(runInTenantPhase).not.toHaveBeenCalled();
});
