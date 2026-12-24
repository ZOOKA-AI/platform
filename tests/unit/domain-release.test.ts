import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/domains/route";

const f = vi.hoisted(() => ({
  context: vi.fn(),
  order: vi.fn(),
  host: vi.fn(),
  manage: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: f.context }));
vi.mock("@/lib/domains/commerce", async (original) => ({
  ...(await original<typeof import("@/lib/domains/commerce")>()),
  order: f.order,
}));
vi.mock("@/lib/domains/hosting", async (original) => ({
  ...(await original<typeof import("@/lib/domains/hosting")>()),
  hostSite: f.host,
}));
vi.mock("@/lib/domains/manage", () => ({ manageDomain: f.manage }));
vi.mock("@/lib/db/projects", () => ({}));
vi.mock("@/lib/integrations/catalog", () => ({}));
vi.mock("@/lib/integrations/oauth/store", () => ({}));
vi.mock("@/lib/integrations/db-phase", () => ({}));

const site = "c29706fb-f502-424d-a621-bfb5e9d610a0";
const domain = "example.com";
const owner = {
  organizationId: "workspace",
  role: "owner",
  user: { type: "regular", id: "member" },
};
const send = (payload: object) =>
  POST(
    new Request("https://example.test/api/domains", {
      method: "POST",
      headers: {
        origin: "https://example.test",
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    })
  );
const command = (action: string) => ({
  action: "SITE",
  id: site,
  command: { action, version: 1 },
});
const record = (action: string) => ({
  action,
  domainName: domain,
  projectId: site,
});

beforeEach(() => {
  vi.resetAllMocks();
  f.context.mockResolvedValue(owner);
  for (const handler of [f.host, f.manage, f.order]) {
    handler.mockImplementation(() => Response.json({ ok: true }));
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test.each(["production", "preview", "development", undefined])(
  "no deployment, routing or DNS writes for a signed-in owner in %s",
  async (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    for (const body of [
      command("DEPLOY"),
      command("ROUTE"),
      record("DNS"),
      record("INITIALIZE_DNS"),
    ]) {
      const result = await send(body);
      expect(result.status).toBe(503);
      expect((await result.json()).code).toBe("PROVIDER_WRITES_DISABLED");
    }
    expect(f.host).not.toHaveBeenCalled();
    expect(f.manage).not.toHaveBeenCalled();
  }
);
test.each([
  ["REGISTER", 1],
  ["REGISTER", 2],
  ["REGISTER", 10],
  ["RENEW", 1],
] as const)(
  "no direct debit even with consent for %s over %i years",
  async (operation, years) => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("PUBLIC_PAID_SUBSCRIPTIONS_ENABLED", "true");
    const response = await send({
      action: "CONFIRM_ORDER",
      confirmDomain: domain,
      acceptRealCharge: true,
      offer: {
        domain,
        operation,
        years,
        site,
        owner: owner.user.id,
        account: "fixture",
        price: "10.00",
        icannFee: "0.20",
        term: String(years),
        id: "db113dd4-e55a-4711-9182-02b2d2536c42",
        expires: Date.now() + 120_000,
      },
      contact:
        operation === "REGISTER"
          ? {
              FirstName: "Sample",
              LastName: "Person",
              City: "Test",
              PostalCode: "00000",
              StateProvince: "Test",
              Address1: "Test",
              Country: "US",
              Phone: "+1.2065550100",
              EmailAddress: "test@example.com",
            }
          : undefined,
    });
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("DOMAIN_FULFILLMENT_NOT_READY");
    expect(f.order).not.toHaveBeenCalled();
  }
);
test("owner can still request quotes, save drafts, read back and verify existing releases", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  const product = { site, domain, operation: "REGISTER", years: 10 };
  expect((await send({ action: "PRICE", product })).status).toBe(200);
  expect(f.order).toHaveBeenCalledWith("workspace", "member", {
    action: "PRICE",
    product,
  });
  for (const step of [
    { action: "OPEN" },
    { action: "SAVE", version: 1, html: "<p>Draft</p>" },
    { action: "VERIFY", version: 1 },
  ]) {
    expect(
      (await send({ action: "SITE", id: site, command: step })).status
    ).toBe(200);
    expect(f.host).toHaveBeenLastCalledWith("workspace", "member", site, step);
  }
  for (const action of ["CHALLENGE", "LINK"]) {
    expect((await send(record(action))).status).toBe(200);
    expect(f.manage).toHaveBeenLastCalledWith(
      "workspace",
      "member",
      action,
      domain,
      site
    );
  }
});
