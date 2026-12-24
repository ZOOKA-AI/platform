import { beforeEach, expect, test, vi } from "vitest";
import { initializeDns } from "@/lib/domains/initialize-dns";

const f = vi.hoisted(() => ({ http: vi.fn(), load: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/projects", () => ({ loadSite: f.load }));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => (fn: () => unknown) => fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthAccessToken: async () => "fixture",
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: async () => ({ accessToken: "fixture|test-data-only" }),
}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: f.http }));
const run = () =>
  initializeDns("workspace", "user", "project", "sample.com", "proof");
const xml = (op: string, result: string) =>
  new Response(
    `<ApiResponse Status="OK"><CommandResponse Type="namecheap.domains.dns.${op}">${result}</CommandResponse></ApiResponse>`
  );
const hosts = (rows: string) =>
  xml(
    "getHosts",
    `<DomainDNSGetHostsResult Domain="sample.com" IsUsingOurDNS="true">${rows}</DomainDNSGetHostsResult>`
  );
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NAMECHEAP_CLIENT_IP", "203.0.113.8");
  f.load.mockResolvedValue({
    state: { project: "prj_demo", deployment: "dpl_demo" },
    registered: "sample.com",
  });
  f.http
    .mockResolvedValueOnce(
      Response.json({
        readyState: "READY",
        projectId: "prj_demo",
        id: "dpl_demo",
      })
    )
    .mockResolvedValueOnce(
      Response.json({ recommendedIPv4: [{ rank: 1, value: ["192.0.2.1"] }] })
    );
});
test("new zone initializes apex and proof and reads both back", async () => {
  f.http
    .mockResolvedValueOnce(hosts(""))
    .mockResolvedValueOnce(
      xml(
        "setHosts",
        '<DomainDNSSetHostsResult Domain="sample.com" IsSuccess="true"/>'
      )
    )
    .mockResolvedValueOnce(
      hosts(
        '<Host Name="@" Type="A" Address="192.0.2.1"/><host Name="_zooka" Type="TXT" Address="proof"/>'
      )
    );
  expect(await run()).toBe("DNS_SUBMITTED");
  const payload = new URLSearchParams(f.http.mock.calls[3][1].body);
  expect(payload.get("Address1")).toBe("192.0.2.1");
  expect(payload.get("Address2")).toBe("proof");
});
test("an existing mail record stops all writes", async () => {
  f.http.mockResolvedValueOnce(
    hosts('<Host Name="@" Type="MX" Address="mail.example.com"/>')
  );
  expect(await run()).toBe("DNS_CONFLICT");
  expect(f.http).toHaveBeenCalledTimes(3);
});
