import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";

const f = vi.hoisted(() => ({
  context: vi.fn(),
  list: vi.fn(),
  attach: vi.fn(),
  txt: vi.fn(),
  read: vi.fn(),
  http: vi.fn(),
  write: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: f.context }));
vi.mock("@/lib/db/projects", () => ({
  listProjects: f.list,
  attachDomain: f.attach,
}));
vi.mock("node:dns/promises", () => ({ resolveTxt: f.txt }));
vi.mock("@/lib/integrations/connectors/execute", () => ({
  runConnectorOperation: f.read,
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => null,
}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: f.http }));
vi.mock("node:fs/promises", () => ({ mkdir: vi.fn(), writeFile: f.write }));

import { POST } from "@/app/api/domains/route";

const site = "c29706fb-f502-424d-a621-bfb5e9d610a0";
const owner = {
  role: "owner",
  organizationId: "tenant",
  user: { id: "owner", type: "regular" },
};
const domainName = "sample-domain.com";
function send(action: string, domain = domainName) {
  return POST(
    new Request("https://example.test/api/domains", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://example.test",
      },
      body: JSON.stringify(
        action === "LIST"
          ? { action }
          : { action, domainName: domain, projectId: site }
      ),
    })
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  f.context.mockResolvedValue(owner);
  f.list.mockResolvedValue([
    { id: site, status: "CREATING", customDomain: null },
  ]);
  vi.stubEnv("NAMECHEAP_CLIENT_IP", "203.0.113.4");
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("NAMECHEAP_SANDBOX_USER", "fixture");
  vi.stubEnv("NAMECHEAP_SANDBOX_KEY", "fixture");
  vi.stubEnv("NAMECHEAP_SANDBOX_WORKSPACE", "tenant");
  vi.stubEnv("NAMECHEAP_SANDBOX_DOMAIN", domainName);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
test("owner lists only this workspace and members cannot link or enumerate", async () => {
  f.read.mockResolvedValue({ ok: true, summary: { items: [] } });
  assert.equal((await send("LIST")).status, 200);
  assert.equal(f.read.mock.calls[0][0].workspaceId, "tenant");
  f.context.mockResolvedValue({ ...owner, role: "member" });
  for (const action of ["LIST", "LINK", "CHALLENGE", "TEST_REGISTER"]) {
    assert.equal((await send(action)).status, 403);
  }
  assert.equal(f.read.mock.calls.length, 1);
  assert.equal(f.list.mock.calls.length, 0);
});
test("TXT is bound to the selected site, workspace and domain and does not publish", async () => {
  const { value, host } = await (await send("CHALLENGE")).json();
  assert.equal(host, `_zooka.${domainName}`);
  f.txt.mockResolvedValue([[value]]);
  assert.equal((await send("LINK", "another.com")).status, 409);
  f.context.mockResolvedValueOnce({ ...owner, organizationId: "another" });
  assert.equal((await send("LINK")).status, 409);
  f.list.mockResolvedValueOnce([]);
  assert.equal((await send("LINK")).status, 404);
  assert.equal(f.attach.mock.calls.length, 0);
  f.attach.mockResolvedValue({ id: site });
  assert.deepEqual(await (await send("LINK")).json(), {
    domain: domainName,
    verified: true,
    published: false,
    certificateVerified: false,
  });
  assert.deepEqual(f.attach.mock.calls[0], [site, "tenant", domainName]);
});
test("no production order even with sandbox configured", async () => {
  for (const action of ["PURCHASE", "RENEW"]) {
    assert.equal((await send(action)).status, 503);
  }
  assert.equal((await send("TEST_RENEW", "other.com")).status, 403);
  vi.stubEnv("NODE_ENV", "production");
  assert.equal((await send("TEST_REGISTER")).status, 403);
  assert.equal(f.http.mock.calls.length, 0);
});
test("test registration and renewal use only the sandbox, never replay an uncertain attempt", async () => {
  for (const [action, command, tag, flag] of [
    ["TEST_REGISTER", "create", "DomainCreateResult", "Registered"],
    ["TEST_RENEW", "renew", "DomainRenewResult", "Renew"],
  ]) {
    f.http.mockResolvedValueOnce(
      new Response(
        `<ApiResponse Status="OK"><CommandResponse Type="namecheap.domains.${command}"><${tag} ${command === "create" ? "Domain" : "DomainName"}="${domainName}" ${flag}="true" OrderID="123"/></CommandResponse></ApiResponse>`
      )
    );
    const result = await send(action);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).purchased, false);
    const [url, init] = f.http.mock.lastCall ?? [];
    assert.equal(url, "https://api.sandbox.namecheap.com/xml.response");
    assert.equal(
      new URLSearchParams(init.body).get("Command"),
      `namecheap.domains.${command}`
    );
  }
  f.http.mockRejectedValueOnce(new Error("timeout"));
  assert.equal((await send("TEST_RENEW")).status, 502);
  f.write.mockRejectedValueOnce({ code: "EEXIST" });
  assert.equal((await send("TEST_RENEW")).status, 409);
  assert.equal(f.http.mock.calls.length, 3);
});

test("preview cannot submit a debit and non-owners cannot initialize DNS or publish", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  assert.equal((await send("CONFIRM_ORDER")).status, 403);
  f.context.mockResolvedValue({ ...owner, role: "admin" });
  for (const action of [
    "SITE",
    "PRICE",
    "CONFIRM_ORDER",
    "INITIALIZE_DNS",
    "DNS",
  ]) {
    assert.equal((await send(action)).status, 403);
  }
  assert.equal(f.http.mock.calls.length, 0);
});
