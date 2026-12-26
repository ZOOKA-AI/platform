import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  charge: vi.fn(),
  ensure: vi.fn(),
  entitlements: vi.fn(),
  list: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("@/lib/mcp/workspace", () => ({
  withMcpWorkspace: (_ctx: unknown, work: () => Promise<unknown>) => work(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/mcp-keys", () => ({
  verifyMcpKey: mocks.verify,
  touchMcpKey: vi.fn(),
}));
vi.mock("@/lib/db/wallet-charge", () => ({
  chargeAllowanceThenCredits: mocks.charge,
}));
vi.mock("@/lib/db/token-wallets", () => ({
  ensureWalletForCurrentPeriod: mocks.ensure,
}));
vi.mock("@/lib/db/leads", () => ({ listLeads: mocks.list }));
vi.mock("@/lib/brand/dna", () => ({}));
vi.mock("@/lib/db/agent-memory", () => ({}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));

import { POST } from "@/app/api/mcp/route";

function call(retry?: string, raw?: string) {
  const headers = new Headers({
    authorization: "Bearer local-fixture",
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
  });
  if (retry !== undefined) {
    headers.set("Idempotency-Key", retry);
  }
  return POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers,
      body:
        raw ??
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "list_leads", arguments: {} },
        }),
    })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.entitlements.mockResolvedValue({ plan: "test" });
  mocks.verify.mockResolvedValue({
    organizationId: "one",
    keyId: "fixture",
    userId: null,
  });
  mocks.list.mockResolvedValue([]);
  mocks.charge.mockResolvedValue({
    ok: true,
    source: "allowance",
    remaining: 9,
  });
});

test("a repeated charge receipt stops a second tool execution", async () => {
  expect((await (await call("req-12")).json()).result.isError).toBeFalsy();
  mocks.charge.mockResolvedValueOnce({
    ok: true,
    duplicate: true,
    source: "credits",
    credits: 1,
    creditBalance: 2,
  });
  expect((await (await call("req-12")).json()).result.isError).toBe(true);
  expect(mocks.list).toHaveBeenCalledTimes(1);
  const key = mocks.charge.mock.calls[0][0].key;
  expect(key).toMatch(/^usage:mcp:[a-f0-9]{64}$/);
  expect(mocks.charge.mock.calls[1][0].key).toEqual(key);
  mocks.verify.mockResolvedValueOnce({
    organizationId: "two",
    keyId: "fixture",
    userId: null,
  });
  await call("req-12");
  expect(mocks.charge.mock.calls[2][0].key).not.toEqual(key);
  mocks.verify.mockResolvedValueOnce({
    organizationId: "one",
    keyId: "other",
    userId: null,
  });
  await call("req-12");
  expect(mocks.charge.mock.calls[3][0].key).not.toEqual(key);
});

test("malformed retry ids fail before tool execution and charging", async () => {
  for (const id of ["", "a b", "x".repeat(129)]) {
    expect((await call(id)).status).toBe(400);
  }
  expect(mocks.charge).not.toHaveBeenCalled();
  expect(mocks.list).not.toHaveBeenCalled();
});

test("a JSON-RPC id alone does not conflate unrelated requests", async () => {
  await call();
  await call();
  expect(mocks.list).toHaveBeenCalledTimes(2);
  const keys = mocks.charge.mock.calls.map(([input]) => input.key);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^usage:mcp:single:/);
  expect(keys[1]).not.toBe(keys[0]);
});

test("a keyed batch is refused before any tool dispatch, even for distinct operations", async () => {
  const ops = ["list_leads", "recall"].map((name, id) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: {} },
  }));
  const response = await call("batch-1", JSON.stringify(ops));
  expect(response.status).toBe(400);
  expect((await response.json()).error).toBe(
    "idempotency_requires_single_operation"
  );
  expect((await call("bad-json", "{")).status).toBe(400);
  expect((await call("big", "x".repeat(4_194_305))).status).toBe(413);
  expect(mocks.list).not.toHaveBeenCalled();
  expect(mocks.charge).not.toHaveBeenCalled();
  expect(mocks.ensure).not.toHaveBeenCalled();
});

test("the wallet initializer only runs after the receipt check admits a fresh request", async () => {
  mocks.charge.mockImplementationOnce(async ({ prepareAllowance }) => {
    expect(mocks.entitlements).toHaveBeenCalledExactlyOnceWith(
      "one",
      expect.any(Function)
    );
    expect(mocks.ensure).not.toHaveBeenCalled();
    await prepareAllowance();
    expect(mocks.entitlements).toHaveBeenCalledTimes(1);
    expect(mocks.ensure).toHaveBeenCalledWith("one", "test");
    return { ok: true, source: "allowance", remaining: 10 };
  });
  await call("monthly");
  mocks.charge.mockResolvedValueOnce({
    ok: true,
    duplicate: true,
    source: "allowance",
    remaining: 10,
  });
  await call("monthly");
  expect(mocks.ensure).toHaveBeenCalledTimes(1);
  expect(mocks.list).toHaveBeenCalledTimes(1);
});
