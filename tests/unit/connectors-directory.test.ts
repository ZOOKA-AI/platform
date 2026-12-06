import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { getWorkspaceContext, getLiveIntegrationStatus, executableProviders, isGoogleDriveConfigured } =
  vi.hoisted(() => ({
    getWorkspaceContext: vi.fn(),
    getLiveIntegrationStatus: vi.fn(),
    executableProviders: vi.fn(),
    isGoogleDriveConfigured: vi.fn(),
  }));

vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext }));
vi.mock("@/lib/integrations/live-status", () => ({ getLiveIntegrationStatus }));
vi.mock("@/lib/integrations/executable", () => ({ executableProviders }));
vi.mock("@/lib/integrations/google-drive/server", () => ({ isGoogleDriveConfigured }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

import { GET } from "@/app/api/integrations/smart-connect/route";

type Plan = {
  providerId: string;
  action: string;
  nameAr: string | null;
  category: string;
  guide: { steps: { ar: string; en: string }[] } | null;
};

async function plans(): Promise<Plan[]> {
  const response = await GET(new Request("https://app.example.test/api/integrations/smart-connect"));
  return ((await response.json()) as { plans: Plan[] }).plans;
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const key of ["SHOPIFY", "SLACK", "NOTION", "GITHUB", "VERCEL", "X", "LINKEDIN", "FACEBOOK_LOGIN"]) {
    vi.stubEnv(`${key}_CLIENT_ID`, "");
    vi.stubEnv(`${key}_CLIENT_SECRET`, "");
  }
  getWorkspaceContext.mockResolvedValue({ organizationId: "org-a", role: "owner", user: { id: "u" } });
  getLiveIntegrationStatus.mockResolvedValue({ connected: new Set(), needsReconnect: new Set() });
  executableProviders.mockResolvedValue({});
  isGoogleDriveConfigured.mockReturnValue(true);
});

afterEach(() => vi.unstubAllEnvs());

describe("connectors directory", () => {
  test("lists every usable catalog connector with its Arabic name, and no coming-soon ones", async () => {
    const list = await plans();
    const ids = list.map((plan) => plan.providerId);
    for (const id of ["gmail", "github", "shopify", "slack", "notion", "hubspot", "meta_ads", "stripe"]) {
      expect(ids).toContain(id);
    }
    expect(ids).not.toContain("google_business");
    expect(new Set(ids).size).toBe(ids.length);
    expect(list.find((plan) => plan.providerId === "shopify")?.nameAr).toBe("شوبيفاي");
  });

  test("the button never promises a consent screen that is not configured", async () => {
    const byId = Object.fromEntries((await plans()).map((plan) => [plan.providerId, plan.action]));
    expect(byId.gmail).toBe("consent");
    expect(byId.github).toBe("token");
    expect(byId.shopify).toBe("token");
    expect(byId.whatsapp).toBe("token");
    expect(byId.n8n).toBe("advanced");
  });

  test("switches to one click as soon as ZOOKA's app is registered", async () => {
    vi.stubEnv("SHOPIFY_CLIENT_ID", "id");
    vi.stubEnv("SHOPIFY_CLIENT_SECRET", "test-only");
    vi.stubEnv("SLACK_CLIENT_ID", "id");
    vi.stubEnv("SLACK_CLIENT_SECRET", "test-only");
    vi.stubEnv("GITHUB_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "test-only");
    const byId = Object.fromEntries((await plans()).map((plan) => [plan.providerId, plan.action]));
    expect(byId.shopify).toBe("shop");
    expect(byId.slack).toBe("consent");
    expect(byId.github).toBe("consent");
  });

  test("key-based connectors carry their step-by-step guide into the dialog", async () => {
    const shopify = (await plans()).find((plan) => plan.providerId === "shopify");
    expect(shopify?.guide?.steps.length).toBeGreaterThan(0);
    expect(shopify?.guide?.steps[0].ar).toMatch(/شوبيفاي/);
    expect(JSON.stringify(shopify?.guide)).not.toMatch(/shpat_|xox[bp]-|sk_live/);
  });
});
