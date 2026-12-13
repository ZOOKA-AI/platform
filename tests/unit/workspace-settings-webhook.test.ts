import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  verify: vi.fn(), phase: vi.fn(), execute: vi.fn(), claim: vi.fn(),
}));
vi.mock("@/lib/db/mcp-keys", () => ({ verifyMcpKey: f.verify }));
vi.mock("@/lib/db/queries", () => ({ db: { execute: f.execute } }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: f.phase }));
vi.mock("@/lib/webhooks/events", () => ({ claimWebhookEvent: f.claim }));
import { POST } from "@/app/api/webhooks/workspace/route";

const data = { id: "e1043584-e776-44ac-8121-0e4f13f3ab62", event: "ping" };
function send(input: unknown) {
  return POST(new Request("https://example.org/api/webhooks/workspace", {
    method: "POST",
    headers: { authorization: "Bearer fixture", "content-type": "application/json" },
    body: JSON.stringify(input),
  }));
}
describe("workspace event receipt", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    f.verify.mockResolvedValue({ keyId: "key", organizationId: "one", userId: "actor" });
    f.phase.mockImplementation((_scope, work) => work());
    f.execute.mockResolvedValue([{ id: "key" }]);
    f.claim.mockResolvedValue(true);
  });
  it("requires a valid key, including after body read", async () => {
    f.verify.mockResolvedValueOnce(null);
    expect((await send(data)).status).toBe(401);
    f.execute.mockResolvedValueOnce([]);
    expect((await send(data)).status).toBe(401);
    expect(f.claim).not.toHaveBeenCalled();
  });
  it("rejects tenant overrides and oversize requests", async () => {
    expect((await send({ ...data, organizationId: "two" })).status).toBe(400);
    expect((await send("x".repeat(1025))).status).toBe(413);
    expect(f.phase).not.toHaveBeenCalled();
  });
  it("uses the authenticated workspace and reports duplicates", async () => {
    f.claim.mockResolvedValueOnce(false);
    expect(await (await send(data)).json()).toEqual({ received: true, duplicate: true });
    expect(f.phase.mock.calls[0][0]).toEqual({ organizationId: "one", userId: "actor" });
    expect(f.claim.mock.calls[0][0].externalId).toBe("one:" + data.id);
  });
  it("never acknowledges a failed ledger write", async () => {
    f.claim.mockRejectedValueOnce(new Error("unavailable"));
    expect((await send(data)).status).toBe(503);
  });
});
