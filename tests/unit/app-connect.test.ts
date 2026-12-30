import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  requireWorkspaceRole,
  saveIntegrationConnection,
  guardedFetch,
  getWorkspaceEntitlements,
} = vi.hoisted(() => ({
  requireWorkspaceRole: vi.fn(),
  saveIntegrationConnection: vi.fn(),
  guardedFetch: vi.fn(),
  getWorkspaceEntitlements: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({ requireWorkspaceRole }));
vi.mock("@/lib/integrations/catalog", () => ({ saveIntegrationConnection }));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch }));
vi.mock("@/lib/saas/entitlements", () => ({ getWorkspaceEntitlements }));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));

import {
  APP_CONNECT,
  getAppConnectClient,
  isAppConnectConfigured,
  normalizeShopDomain,
  verifyShopifyHmac,
} from "@/lib/integrations/oauth/app-connect";
import {
  finishAppConnect,
  startAppConnect,
} from "@/lib/integrations/oauth/app-connect-routes";

const SECRET = "test-only-shopify-secret";
const ORIGIN = "https://app.example.test";

function sign(params: Record<string, string>) {
  const message = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHmac("sha256", SECRET).update(message).digest("hex");
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-only-auth-secret");
  vi.stubEnv("SHOPIFY_CLIENT_ID", "shop-client");
  vi.stubEnv("SHOPIFY_CLIENT_SECRET", SECRET);
  vi.stubEnv("SLACK_CLIENT_ID", "slack-client");
  vi.stubEnv("SLACK_CLIENT_SECRET", "test-only-slack-secret");
  vi.stubEnv("NOTION_CLIENT_ID", "");
  vi.stubEnv("NOTION_CLIENT_SECRET", "");
  requireWorkspaceRole.mockResolvedValue({
    organizationId: "org-a",
    user: { id: "user-a", type: "regular" },
    role: "owner",
  });
  getWorkspaceEntitlements.mockResolvedValue({ canConnectIntegrations: true });
});

afterEach(() => vi.unstubAllEnvs());

describe("shop domain", () => {
  test("accepts a name, a host or a pasted URL, and nothing outside myshopify.com", () => {
    expect(normalizeShopDomain("mystore")).toBe("mystore.myshopify.com");
    expect(normalizeShopDomain(" MyStore.myshopify.com ")).toBe(
      "mystore.myshopify.com"
    );
    expect(normalizeShopDomain("https://mystore.myshopify.com/admin")).toBe(
      "mystore.myshopify.com"
    );
    expect(normalizeShopDomain("evil.example.com")).toBeNull();
    expect(normalizeShopDomain("169.254.169.254")).toBeNull();
    expect(normalizeShopDomain("mystore.myshopify.com.evil.io")).toBeNull();
    expect(normalizeShopDomain("")).toBeNull();
  });
});

describe("shopify hmac", () => {
  test("accepts Shopify's signature and refuses a tampered callback", () => {
    const params = {
      code: "c1",
      shop: "mystore.myshopify.com",
      state: "s1",
      timestamp: "1",
    };
    const good = new URLSearchParams({ ...params, hmac: sign(params) });
    expect(verifyShopifyHmac(good, SECRET)).toBe(true);
    const tampered = new URLSearchParams({
      ...params,
      shop: "other.myshopify.com",
      hmac: sign(params),
    });
    expect(verifyShopifyHmac(tampered, SECRET)).toBe(false);
    expect(verifyShopifyHmac(new URLSearchParams(params), SECRET)).toBe(false);
  });
});

describe("configuration", () => {
  test("one-click is offered only when ZOOKA's app is registered", () => {
    expect(isAppConnectConfigured("shopify")).toBe(true);
    expect(isAppConnectConfigured("notion")).toBe(false);
    expect(getAppConnectClient("notion", ORIGIN)).toBeNull();
    expect(getAppConnectClient("shopify", ORIGIN)?.redirectUri).toBe(
      `${ORIGIN}/api/integrations/shopify/callback`
    );
  });

  test("stores credentials in the shape the existing connectors parse", () => {
    expect(
      APP_CONNECT.shopify.credentialFrom(
        { access_token: "shpat_x" },
        "s.myshopify.com"
      )
    ).toBe("shpat_x|s.myshopify.com");
    expect(
      APP_CONNECT.slack.credentialFrom(
        { ok: false, access_token: "xoxb" },
        null
      )
    ).toBeNull();
    expect(
      APP_CONNECT.slack.credentialFrom(
        { ok: true, access_token: "xoxb-1" },
        null
      )
    ).toBe("xoxb-1");
    expect(APP_CONNECT.notion.credentialFrom({}, null)).toBeNull();
  });
});

async function startShopify(shop: string | null) {
  const url = `${ORIGIN}/api/integrations/shopify/connect${shop ? `?shop=${shop}` : ""}`;
  return startAppConnect(new Request(url), "shopify");
}

function stateFrom(response: Response) {
  const location = new URL(response.headers.get("location") ?? "");
  const cookie = /oauth_state_shopify=([^;]+)/.exec(
    response.headers.get("set-cookie") ?? ""
  )?.[1];
  return {
    location,
    state: location.searchParams.get("state") ?? "",
    cookie: cookie ?? "",
  };
}

function callback(params: Record<string, string>, cookie: string) {
  const query = new URLSearchParams({ ...params, hmac: sign(params) });
  return new Request(`${ORIGIN}/api/integrations/shopify/callback?${query}`, {
    headers: { cookie: `oauth_state_shopify=${cookie}` },
  });
}

describe("shopify one-click flow", () => {
  test("asks for the store first", async () => {
    const response = await startShopify(null);
    expect(response.headers.get("location")).toContain("shopify=shop_required");
  });

  test("sends the admin to the store's own consent screen", async () => {
    const { location, state, cookie } = stateFrom(
      await startShopify("mystore")
    );
    expect(location.origin).toBe("https://mystore.myshopify.com");
    expect(location.pathname).toBe("/admin/oauth/authorize");
    expect(location.searchParams.get("scope")).toBe(
      "read_products,read_orders"
    );
    expect(state.length).toBeGreaterThan(20);
    expect(cookie).toContain("org-a.user-a.");
  });

  test("connects after consent, proving the token before storing it", async () => {
    const { state, cookie } = stateFrom(await startShopify("mystore"));
    guardedFetch
      .mockResolvedValueOnce(
        json({ access_token: "shpat_live", scope: "read_products,read_orders" })
      )
      .mockResolvedValueOnce(
        json({
          data: {
            shop: {
              primaryDomain: { host: "mystore.com" },
              name: "My Store",
              myshopifyDomain: "mystore.myshopify.com",
            },
          },
        })
      );
    const response = await finishAppConnect(
      callback(
        { code: "c1", shop: "mystore.myshopify.com", state, timestamp: "1" },
        cookie
      ),
      "shopify"
    );
    expect(response.headers.get("location")).toContain("shopify=success");
    expect(guardedFetch.mock.calls[0][0]).toBe(
      "https://mystore.myshopify.com/admin/oauth/access_token"
    );
    expect(guardedFetch.mock.calls[1]).toEqual([
      "https://mystore.myshopify.com/admin/api/2026-07/graphql.json",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Content-Type": "application/json",
        }),
        body: expect.stringContaining("query ZookaShop"),
      }),
    ]);
    expect(saveIntegrationConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "org-a",
        userId: "user-a",
        providerId: "shopify",
        displayName: "My Store",
        tokens: expect.objectContaining({
          accessToken: "shpat_live|mystore.myshopify.com",
        }),
      })
    );
  });

  test("refuses a callback for a different store than the one started", async () => {
    const { state, cookie } = stateFrom(await startShopify("mystore"));
    const response = await finishAppConnect(
      callback(
        { code: "c1", shop: "other.myshopify.com", state, timestamp: "1" },
        cookie
      ),
      "shopify"
    );
    expect(response.headers.get("location")).toContain("shopify=error");
    expect(guardedFetch).not.toHaveBeenCalled();
    expect(saveIntegrationConnection).not.toHaveBeenCalled();
  });

  test("refuses when another user finishes the flow", async () => {
    const { state, cookie } = stateFrom(await startShopify("mystore"));
    requireWorkspaceRole.mockResolvedValue({
      organizationId: "org-a",
      user: { id: "user-b", type: "regular" },
      role: "owner",
    });
    const response = await finishAppConnect(
      callback(
        { code: "c1", shop: "mystore.myshopify.com", state, timestamp: "1" },
        cookie
      ),
      "shopify"
    );
    expect(response.headers.get("location")).toContain("shopify=error");
    expect(saveIntegrationConnection).not.toHaveBeenCalled();
  });

  test("never stores a token the store does not accept", async () => {
    const { state, cookie } = stateFrom(await startShopify("mystore"));
    guardedFetch
      .mockResolvedValueOnce(json({ access_token: "shpat_bad" }))
      .mockResolvedValueOnce(json({ errors: "Invalid API key" }, 401));
    const response = await finishAppConnect(
      callback(
        { code: "c1", shop: "mystore.myshopify.com", state, timestamp: "1" },
        cookie
      ),
      "shopify"
    );
    expect(response.headers.get("location")).toContain("shopify=token_failed");
    expect(saveIntegrationConnection).not.toHaveBeenCalled();
  });

  test("rejects GraphQL authorization errors even when Shopify returns HTTP 200", async () => {
    const { state, cookie } = stateFrom(await startShopify("mystore"));
    guardedFetch
      .mockResolvedValueOnce(json({ access_token: "shpat_bad" }))
      .mockResolvedValueOnce(json({ errors: [{ message: "Access denied" }] }));
    const response = await finishAppConnect(
      callback(
        { code: "c1", shop: "mystore.myshopify.com", state, timestamp: "1" },
        cookie
      ),
      "shopify"
    );
    expect(response.headers.get("location")).toContain("shopify=token_failed");
    expect(saveIntegrationConnection).not.toHaveBeenCalled();
  });
});

describe("unconfigured providers", () => {
  test("fall back to the pasted-token card", async () => {
    const response = await startAppConnect(
      new Request(`${ORIGIN}/api/integrations/notion/connect`),
      "notion"
    );
    expect(response.headers.get("location")).toContain("notion=unavailable");
  });
});

test("keeps a Notion OAuth refresh grant alongside its verified access token", async () => {
  vi.stubEnv("NOTION_CLIENT_ID", "notion-fixture");
  vi.stubEnv("NOTION_CLIENT_SECRET", "notion-fixture-secret");
  const start = await startAppConnect(
    new Request(`${ORIGIN}/api/integrations/notion/connect`),
    "notion"
  );
  const state = new URL(start.headers.get("location") ?? "").searchParams.get(
    "state"
  );
  const cookie = (start.headers.get("set-cookie") ?? "").split(";")[0];
  guardedFetch
    .mockResolvedValueOnce(
      json({
        access_token: "notion-access-fixture",
        refresh_token: "notion-refresh-fixture",
      })
    )
    .mockResolvedValueOnce(
      json({ id: "bot-id", name: "Notion fixture", type: "bot" })
    );
  const callback = await finishAppConnect(
    new Request(
      `${ORIGIN}/api/integrations/notion/callback?code=fixture&state=${state}`,
      {
        headers: { cookie },
      }
    ),
    "notion"
  );
  expect(callback.headers.get("location")).toContain("notion=success");
  expect(saveIntegrationConnection).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceId: "org-a",
      providerId: "notion",
      expiresAt: null,
      tokens: expect.objectContaining({
        accessToken: "notion-access-fixture",
        refreshToken: "notion-refresh-fixture",
        connectedVia: "oauth",
        expiresAt: null,
      }),
    })
  );
});
