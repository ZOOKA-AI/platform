import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  getWorkspaceContext,
  getLiveIntegrationStatus,
  executableProviders,
  isGoogleDriveConfigured,
} = vi.hoisted(() => ({
  getWorkspaceContext: vi.fn(),
  getLiveIntegrationStatus: vi.fn(),
  executableProviders: vi.fn(),
  isGoogleDriveConfigured: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: getWorkspaceContext,
}));
vi.mock("@/lib/integrations/live-status", () => ({ getLiveIntegrationStatus }));
vi.mock("@/lib/integrations/executable", () => ({ executableProviders }));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => (work: () => Promise<unknown>) => work(),
}));

import { GET } from "@/app/api/integrations/smart-connect/route";

interface Plan {
  providerId: string;
  action: string;
  nameAr: string | null;
  category: string;
  guide: { steps: { ar: string; en: string }[] } | null;
}

async function plans(): Promise<Plan[]> {
  const response = await GET(
    new Request("https://app.example.test/api/integrations/smart-connect")
  );
  return ((await response.json()) as { plans: Plan[] }).plans;
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const key of [
    "SHOPIFY",
    "SLACK",
    "NOTION",
    "GITHUB",
    "VERCEL",
    "X",
    "LINKEDIN",
    "FACEBOOK_LOGIN",
  ]) {
    vi.stubEnv(`${key}_CLIENT_ID`, "");
    vi.stubEnv(`${key}_CLIENT_SECRET`, "");
  }
  getWorkspaceContext.mockResolvedValue({
    organizationId: "org-a",
    role: "owner",
    user: { id: "u", type: "regular" },
  });
  getLiveIntegrationStatus.mockResolvedValue({
    connected: new Set(),
    needsReconnect: new Set(),
  });
  executableProviders.mockResolvedValue({});
  isGoogleDriveConfigured.mockReturnValue(true);
});

afterEach(() => vi.unstubAllEnvs());

describe("connectors directory", () => {
  test("unauthenticated requests cannot read stored or executed provider status", async () => {
    getWorkspaceContext.mockResolvedValue(null);
    const response = await GET(
      new Request("https://preview.example.test/api/integrations/smart-connect")
    );
    expect(response.status).toBe(401);
    expect(getLiveIntegrationStatus).not.toHaveBeenCalled();
    expect(executableProviders).not.toHaveBeenCalled();
  });

  test("lists every usable catalog connector with its Arabic name, and no coming-soon ones", async () => {
    const list = await plans();
    const ids = list.map((plan) => plan.providerId);
    for (const id of [
      "gmail",
      "github",
      "shopify",
      "slack",
      "notion",
      "hubspot",
      "meta_ads",
      "stripe",
    ]) {
      expect(ids).toContain(id);
    }
    expect(ids).not.toContain("google_business");
    expect(new Set(ids).size).toBe(ids.length);
    expect(list.find((plan) => plan.providerId === "shopify")?.nameAr).toBe(
      "شوبيفاي"
    );
  });

  test("shows the entire directory to a member in another workspace with only that workspace's status", async () => {
    getWorkspaceContext.mockResolvedValue({
      organizationId: "org-b",
      role: "member",
      user: { id: "member-b", type: "regular" },
    });
    const response = await GET(
      new Request(
        "https://preview.example.test/api/integrations/smart-connect?organizationId=org-a&userId=u"
      )
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.canTest).toBe(true);
    expect(body.displayedOrganizationId).toBe("org-b");
    expect(body.upcoming).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ providerId: "google_business" }),
      ])
    );
    const ids = [...body.plans, ...body.upcoming].map(
      (plan: Plan) => plan.providerId
    );
    const { INTEGRATION_PROVIDERS } = await import(
      "@/lib/integrations/providers"
    );
    expect(ids).toEqual(
      expect.arrayContaining(INTEGRATION_PROVIDERS.map((entry) => entry.id))
    );
    expect(ids.length).toBe(new Set(ids).size);
    expect(getLiveIntegrationStatus).toHaveBeenCalledWith(
      "org-b",
      expect.anything()
    );
    expect(executableProviders).toHaveBeenCalledOnce();
    expect(executableProviders).toHaveBeenCalledWith("org-b", "member-b");
  });

  test("the button never promises a consent screen that is not configured", async () => {
    const byId = Object.fromEntries(
      (await plans()).map((plan) => [plan.providerId, plan.action])
    );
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
    const byId = Object.fromEntries(
      (await plans()).map((plan) => [plan.providerId, plan.action])
    );
    expect(byId.shopify).toBe("shop");
    expect(byId.slack).toBe("consent");
    expect(byId.github).toBe("consent");
  });

  test("key-based connectors carry their step-by-step guide into the dialog", async () => {
    const shopify = (await plans()).find(
      (plan) => plan.providerId === "shopify"
    );
    expect(shopify?.guide?.steps.length).toBeGreaterThan(0);
    expect(shopify?.guide?.steps[0].ar).toMatch(/شوبيفاي/);
    expect(JSON.stringify(shopify?.guide)).not.toMatch(
      /shpat_|xox[bp]-|sk_live/
    );
  });
});
