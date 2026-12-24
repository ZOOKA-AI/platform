import { beforeEach, expect, test, vi } from "vitest";
import { order, orderInput } from "@/lib/domains/commerce";

vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({
  http: vi.fn(),
  claim: vi.fn(),
  save: vi.fn(),
  store: vi.fn(),
}));
vi.mock("@/lib/db/projects", () => ({
  claimOffer: f.claim,
  receipt: f.save,
  storeOffer: f.store,
  loadSite: async () => ({}),
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => (fn: () => unknown) => fn(),
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: async () => ({ accessToken: "fixture|test-data-only" }),
}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: f.http }));
const domain = "example.com";
const site = "c29706fb-f502-424d-a621-bfb5e9d610a0";
const send = (input: unknown) => order("a", "b", orderInput.parse(input));
const envelope = (cmd: string, xml: string) =>
  new Response(
    `<ApiResponse Status="OK"><CommandResponse Type="namecheap.${cmd}">${xml}</CommandResponse></ApiResponse>`
  );
function pricing(operation: string, price = "10.00", years = 1) {
  f.http.mockResolvedValueOnce(
    envelope(
      "domains.check",
      `<DomainCheckResult Domain="example.com" Available="${operation === "REGISTER"}" ErrorNo="0" IsPremiumName="false"/>`
    )
  );
  if (operation === "RENEW") {
    f.http.mockResolvedValueOnce(
      envelope(
        "domains.getList",
        '<DomainGetListResult><Domain Name="example.com" Expires="12/01/2027" IsExpired="false" AutoRenew="false"/></DomainGetListResult>'
      )
    );
  }
  f.http.mockResolvedValueOnce(
    envelope(
      "users.getPricing",
      `<UserGetPricingResult><ProductType Name="DOMAIN"><ProductCategory Name="${operation}"><Product Name="com"><Price Duration="${years}" DurationType="YEAR" Currency="USD" Price="${price}"/></Product></ProductCategory></ProductType></UserGetPricingResult>`
    )
  );
}
async function prepare(operation: string, years = 1) {
  pricing(operation, "10.00", years);
  const { offer } = await (
    await send({ action: "PRICE", product: { site, domain, operation, years } })
  ).json();
  return {
    action: "CONFIRM_ORDER",
    offer,
    acceptRealCharge: true,
    confirmDomain: domain,
    contact:
      operation === "REGISTER"
        ? {
            FirstName: "Test",
            LastName: "Example",
            City: "Test",
            PostalCode: "00000",
            StateProvince: "Test",
            Address1: "Test",
            Country: "US",
            Phone: "+1.2065550100",
            EmailAddress: "test@example.com",
          }
        : undefined,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NAMECHEAP_CLIENT_IP", "203.0.113.9");
  f.claim.mockResolvedValue(true);
  f.save.mockResolvedValue(true);
  f.store.mockResolvedValue(true);
});
test("billing requires consent, a fresh offer, matching account and an atomic claim", async () => {
  const input = await prepare("REGISTER");
  expect(input.offer.price).toBe("10.00");
  expect(
    orderInput.safeParse({ ...input, acceptRealCharge: false }).success
  ).toBe(false);
  expect((await send({ ...input, confirmDomain: "wrong.com" })).status).toBe(
    409
  );
  pricing("REGISTER", "12");
  expect((await send(input)).status).toBe(409);
  expect(f.claim).not.toHaveBeenCalled();
  pricing("REGISTER");
  f.claim.mockResolvedValueOnce(false);
  expect((await send(input)).status).toBe(409);
  expect(f.http).toHaveBeenCalledTimes(6);
});
test.each(["REGISTER", "RENEW"])(
  "records confirmed %s only after matching the response",
  async (operation) => {
    const input = await prepare(operation);
    pricing(operation);
    f.http.mockResolvedValueOnce(
      operation === "REGISTER"
        ? envelope(
            "domains.create",
            '<DomainCreateResult Domain="example.com" Registered="true" ChargedAmount="10.00" OrderID="123"/>'
          )
        : envelope(
            "domains.renew",
            '<DomainRenewResult DomainName="example.com" Renew="true" ChargedAmount="10.00" OrderID="123"/>'
          )
    );
    const response = await send(input);
    expect((await response.json()).code).toBe("CONFIRMED");
    expect(f.save).toHaveBeenCalledOnce();
    expect(JSON.stringify(f.claim.mock.calls)).not.toContain(
      "test@example.com"
    );
  }
);
test("a timeout after submission requires reconciliation and never retries", async () => {
  const input = await prepare("REGISTER");
  pricing("REGISTER");
  f.http.mockRejectedValueOnce(new Error("timeout"));
  expect((await (await send(input)).json()).code).toBe("RECONCILE");
  expect(f.http).toHaveBeenCalledTimes(5);
  expect(f.save).not.toHaveBeenCalled();
});
test("never substitutes a one-year rate for ten years", async () => {
  pricing("REGISTER");
  const result = await send({
    action: "PRICE",
    product: { site, domain, operation: "REGISTER", years: 10 },
  });
  expect((await result.json()).code).toBe("PRICE_UNCONFIRMED");
  expect(f.store).not.toHaveBeenCalled();
});
test("ten-year registration uses the quoted duration and reports provider auto-renew", async () => {
  const input = await prepare("REGISTER", 10);
  expect(input.offer.years).toBe(10);
  pricing("REGISTER", "10.00", 10);
  f.http
    .mockResolvedValueOnce(
      envelope(
        "domains.create",
        '<DomainCreateResult Domain="example.com" Registered="true" ChargedAmount="100.00" OrderID="123"/>'
      )
    )
    .mockResolvedValueOnce(
      envelope(
        "domains.getList",
        '<DomainGetListResult><Domain Name="example.com" Expires="12/01/2036" IsExpired="false" AutoRenew="true"/></DomainGetListResult>'
      )
    );
  const response = await (await send(input)).json();
  expect(response).toMatchObject({ code: "CONFIRMED", autoRenew: true });
  expect(new URLSearchParams(f.http.mock.calls[4][1].body).get("Years")).toBe(
    "10"
  );
  expect(f.claim).toHaveBeenCalledOnce();
});
test("two-year registration requests free privacy and reports actual renewal status", async () => {
  const input = await prepare("REGISTER", 2);
  expect(input.offer.years).toBe(2);
  pricing("REGISTER", "10.00", 2);
  f.http
    .mockResolvedValueOnce(
      envelope(
        "domains.create",
        '<DomainCreateResult Domain="example.com" Registered="true" ChargedAmount="20.00" OrderID="123"/>'
      )
    )
    .mockResolvedValueOnce(
      envelope(
        "domains.getList",
        '<DomainGetListResult><Domain Name="example.com" Expires="12/01/2028" IsExpired="false" AutoRenew="false" WhoisGuard="ENABLED"/></DomainGetListResult>'
      )
    );
  const response = await (await send(input)).json();
  expect(response).toMatchObject({
    code: "CONFIRMED",
    autoRenew: false,
    privacy: true,
  });
  const params = new URLSearchParams(f.http.mock.calls[4][1].body);
  expect(params.get("Years")).toBe("2");
  expect(params.get("AddFreeWhoisguard")).toBe("yes");
  expect(params.get("WGEnabled")).toBe("yes");
  expect(params.has("AddFreePositiveSSL")).toBe(false);
  expect(f.claim).toHaveBeenCalledOnce();
});
test("two-year confirmation cannot fall back to one-year pricing", async () => {
  const input = await prepare("REGISTER", 2);
  pricing("REGISTER");
  expect((await (await send(input)).json()).code).toBe("PRICE_UNCONFIRMED");
  expect(f.claim).not.toHaveBeenCalled();
});
