import { beforeEach, expect, test, vi } from "vitest";
import { hostSite } from "@/lib/domains/hosting";
import { manageDomain } from "@/lib/domains/manage";

const f = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  http: vi.fn(),
  ns: vi.fn(),
  txt: vi.fn(),
  token: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({ resolveNs: f.ns, resolveTxt: f.txt }));
vi.mock("@/lib/db/projects", () => ({
  loadSite: f.load,
  replaceSite: f.save,
  listProjects: async () => [{ id: "one", status: "CREATING" }],
}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: f.http }));
vi.mock("@/lib/integrations/connectors/execute", () => ({
  runConnectorOperation: vi.fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthAccessToken: f.token,
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => (work: () => unknown) => work(),
}));
const run = (command: Parameters<typeof hostSite>[3]) =>
  hostSite("tenant", "owner", "one", command);
beforeEach(() => {
  vi.resetAllMocks();
  f.load.mockResolvedValue({ state: { version: 1, history: ["<p>one</p>"] } });
  f.token.mockResolvedValue("fixture");
  f.save.mockResolvedValue(true);
});
test("draft isolation, revision conflict and atomic deployment reservation", async () => {
  f.load.mockResolvedValueOnce(null);
  expect((await run({ action: "OPEN" })).status).toBe(404);
  expect(f.load).toHaveBeenCalledWith("tenant", "one");
  expect((await run({ action: "SAVE", version: 0, html: "old" })).status).toBe(
    409
  );
  expect(
    (await (await run({ action: "SAVE", version: 1, html: "new" })).json())
      .state.history
  ).toEqual(["new", "<p>one</p>"]);
  f.save.mockResolvedValueOnce(false);
  expect((await run({ action: "DEPLOY", version: 1 })).status).toBe(409);
  expect(f.http).not.toHaveBeenCalled();
});
test("isolated static site requires READY and an exact HTTPS revision before claiming success", async () => {
  const deployed = {
    projectId: "prj_demo",
    id: "dpl_demo",
    url: "sample.vercel.app",
    readyState: "READY",
  };
  f.http
    .mockResolvedValueOnce(Response.json({ id: "prj_demo" }))
    .mockResolvedValueOnce(Response.json(deployed));
  const { state, code } = await (
    await run({ action: "DEPLOY", version: 1 })
  ).json();
  expect(code).toBe("SUBMITTED");
  expect(JSON.parse(f.http.mock.calls[1][1].body).files[0]).toEqual({
    file: "index.html",
    data: "<p>one</p>",
  });
  f.load.mockResolvedValue({ state });
  const verify = async () =>
    (await run({ action: "VERIFY", version: state.version })).json();
  f.http.mockResolvedValueOnce(
    Response.json({ ...deployed, readyState: "BUILDING" })
  );
  expect((await verify()).code).toBe("NOT_READY");
  f.http
    .mockResolvedValueOnce(Response.json(deployed))
    .mockResolvedValueOnce(new Response("stale"));
  expect((await verify()).code).toBe("TLS_PENDING");
  f.http
    .mockResolvedValueOnce(Response.json(deployed))
    .mockResolvedValueOnce(new Response(state.revision));
  expect((await verify()).verifiedUrl).toBe("https://sample.vercel.app");
  expect(f.http.mock.lastCall?.[1].headers).toBeUndefined();
});
test("never replace external DNS or a competing ownership record", async () => {
  const add = async () =>
    manageDomain("tenant", "owner", "DNS", "example.com", "one");
  f.ns
    .mockResolvedValueOnce(["ns.example.com"])
    .mockResolvedValue(["ns1.vercel-dns.com"]);
  expect((await add()).status).toBe(409);
  f.txt.mockResolvedValueOnce([["existing"]]).mockResolvedValue([]);
  expect((await add()).status).toBe(409);
  expect(f.http).not.toHaveBeenCalled();
  f.http.mockResolvedValueOnce(Response.json({ uid: "proof" }));
  expect((await add()).status).toBe(202);
  expect(JSON.parse(f.http.mock.calls[0][1].body)).toMatchObject({
    name: "_zooka",
    type: "TXT",
  });
});
test("preflight checks hosting without deploying or changing the revision", async () => {
  f.http.mockResolvedValueOnce(Response.json({ user: { id: "test" } }));
  expect(await (await run({ action: "PREFLIGHT" })).json()).toEqual({
    code: "PREPARED",
    version: 1,
  });
  f.token.mockResolvedValueOnce(null);
  expect((await run({ action: "PREFLIGHT" })).status).toBe(409);
  expect(f.save).not.toHaveBeenCalled();
});
