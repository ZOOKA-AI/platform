import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  workspace: vi.fn(),
  open: vi.fn(),
  connect: vi.fn(),
  close: vi.fn(),
  alive: vi.fn(),
}));
vi.mock("@/lib/live/realtime-stop-worker", () => ({
  stopWorkerAlive: mocks.alive,
}));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: mocks.workspace,
}));
vi.mock("@/lib/computer/metering", () => ({
  isInternalWorkspace: (org: string) => org === "internal",
}));
vi.mock("@/lib/db/internal-budget-client", () => ({
  internalBudgetConnection: mocks.connect,
}));
vi.mock("@/lib/live/realtime-internal-call", () => ({
  openInternalRealtimeCall: mocks.open,
}));

import { DELETE, GET, POST } from "@/app/api/live/realtime/route";

const operationId = "c679c9b1-a851-41f0-b033-91967ffc8ee6";
const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
function request(method: string, body: object, origin = "https://zooka.test") {
  return new Request("https://zooka.test/api/live/realtime", {
    method,
    headers: { origin },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ZOOKA_REALTIME_INTERNAL_ENABLED", "1");
  vi.stubEnv("ZOOKA_REALTIME_INTERNAL_RESERVED_MICROS", "50000");
  vi.stubEnv("OPENAI_REALTIME_API_KEY", "test-key");
  vi.stubEnv("DATABASE_URL_INTERNAL_BUDGET", "test-connection");
  mocks.workspace.mockResolvedValue({
    organizationId: "internal",
    user: { id: "owner" },
  });
  mocks.connect.mockResolvedValue(vi.fn().mockResolvedValue([{ ready: true }]));
  mocks.open.mockResolvedValue({ answer: "v=0", close: mocks.close });
  mocks.close.mockResolvedValue({ ended: true, settled: true });
  mocks.alive.mockResolvedValue(true);
});

afterEach(() => vi.unstubAllEnvs());

test("does not open a provider call without settings, internal access, and same-origin requests", async () => {
  expect(
    (await POST(request("POST", { operationId, offer }, "https://other.test")))
      .status
  ).toBe(403);
  mocks.workspace.mockResolvedValueOnce({
    organizationId: "external",
    user: { id: "owner" },
  });
  expect((await POST(request("POST", { operationId, offer }))).status).toBe(
    403
  );
  vi.stubEnv("DATABASE_URL_INTERNAL_BUDGET", "");
  expect(await (await GET()).json()).toEqual({ available: false });
  expect((await POST(request("POST", { operationId, offer }))).status).toBe(
    503
  );
  expect(mocks.open).not.toHaveBeenCalled();
});

test("exchanges SDP for the internal owner and processes stop on the original call", async () => {
  const sql = vi
    .fn()
    .mockResolvedValueOnce([{ ready: true }])
    .mockResolvedValueOnce([{ ready: true }])
    .mockResolvedValue([{ closing: true, ended: false }]);
  mocks.connect.mockResolvedValue(sql);
  expect(await (await GET()).json()).toEqual({ available: true });

  const response = await POST(request("POST", { operationId, offer }));
  expect(response.headers.get("content-type")).toBe("application/sdp");
  expect(await response.text()).toBe("v=0");
  const opened = mocks.open.mock.calls[0][0];
  expect(opened).toEqual({
    operationId: expect.any(String),
    apiKey: "test-key",
    reservedMicros: 50_000,
    maxDurationMs: 150_000,
    offer,
  });
  expect(opened.operationId).not.toBe(operationId);
  expect((await DELETE(request("DELETE", { operationId }))).status).toBe(202);
  expect(sql.mock.calls[2][1]).toBe(opened.operationId);
  await mocks.after.mock.calls[0][0]();
  expect(sql.mock.calls[3][1]).toBe(opened.operationId);
  expect(mocks.close).toHaveBeenCalledOnce();
});

test("binds a stop request to the authenticated user and workspace", async () => {
  const sql = vi
    .fn()
    .mockResolvedValueOnce([{ ready: true }])
    .mockResolvedValue([]);
  mocks.connect.mockResolvedValue(sql);
  await POST(request("POST", { operationId, offer }));
  mocks.workspace.mockResolvedValue({
    organizationId: "internal",
    user: { id: "other-owner" },
  });
  await DELETE(request("DELETE", { operationId }));
  expect(sql.mock.calls[1][1]).not.toBe(
    mocks.open.mock.calls[0][0].operationId
  );
});

test("does not advertise voice when the configured finance role cannot read its ledger", async () => {
  const sql = vi.fn().mockRejectedValue(new Error("private database details"));
  mocks.connect.mockResolvedValue(sql);
  const response = await GET();
  expect(await response.json()).toEqual({
    available: false,
    reason: "finance_unavailable",
  });
  expect(mocks.open).not.toHaveBeenCalled();
});

test("closes an opened call if registering its background supervision fails", async () => {
  mocks.after.mockImplementationOnce(() => {
    throw new Error("supervision unavailable");
  });
  const response = await POST(request("POST", { operationId, offer }));
  expect(response.status).toBe(503);
  expect(mocks.close).toHaveBeenCalledOnce();
  expect(await response.json()).toEqual({ error: "realtime_unavailable" });
});

test("attempts provider cleanup when the supervisor loses the ledger row", async () => {
  mocks.connect.mockResolvedValue(
    vi
      .fn()
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValue([])
  );
  expect((await POST(request("POST", { operationId, offer }))).status).toBe(
    200
  );
  await mocks.after.mock.calls[0][0]();
  expect(mocks.close).toHaveBeenCalledOnce();
});

test("rejects incomplete finance grants before opening a provider call", async () => {
  mocks.connect.mockResolvedValue(
    vi.fn().mockResolvedValue([{ ready: false }])
  );
  expect(await (await GET()).json()).toEqual({
    available: false,
    reason: "finance_unavailable",
  });
  const response = await POST(request("POST", { operationId, offer }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "finance_unavailable" });
  expect(mocks.open).not.toHaveBeenCalled();
});

test("no call starts while the independent stop worker is not visibly running", async () => {
  mocks.alive.mockResolvedValue(false);
  expect(await (await GET()).json()).toEqual({
    available: false,
    reason: "stop_worker_unavailable",
  });
  const response = await POST(request("POST", { operationId, offer }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "stop_worker_unavailable" });
  expect(mocks.open).not.toHaveBeenCalled();
});

test("an error while checking the stop worker reads as down", async () => {
  mocks.alive.mockRejectedValue(new Error("pg_locks unreadable"));
  const response = await POST(request("POST", { operationId, offer }));
  expect(response.status).toBe(503);
  expect(mocks.open).not.toHaveBeenCalled();
});
