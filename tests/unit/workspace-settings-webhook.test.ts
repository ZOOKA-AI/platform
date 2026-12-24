import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  verify: vi.fn(),
  phase: vi.fn(),
  execute: vi.fn(),
  values: vi.fn(),
  returning: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/lib/db/mcp-keys", () => ({ verifyMcpKey: f.verify }));
vi.mock("@/lib/db/queries", () => ({
  db: { execute: f.execute },
  adminDb: () => ({ insert: () => ({ values: f.values }) }),
}));
vi.mock("@/lib/db/schema", () => ({
  webhookEvent: { provider: "provider", externalId: "externalId", id: "id" },
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: f.phase }));
vi.mock("@sentry/nextjs", () => ({ captureException: f.capture }));

import { POST } from "@/app/api/webhooks/workspace/route";
import { claimWebhookEvent } from "@/lib/webhooks/events";

const data = { id: "e1043584-e776-44ac-8121-0e4f13f3ab62", event: "ping" };
function send(input: unknown) {
  return POST(
    new Request("https://example.org/api/webhooks/workspace", {
      method: "POST",
      headers: {
        authorization: "Bearer fixture",
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    })
  );
}
describe("workspace event receipt", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    f.verify.mockResolvedValue({
      keyId: "key",
      organizationId: "one",
      userId: "actor",
    });
    f.phase.mockImplementation((_scope, work) => work());
    f.execute.mockResolvedValue([{ id: "key" }]);
    f.values.mockReturnValue({
      onConflictDoNothing: () => ({ returning: f.returning }),
    });
    f.returning.mockResolvedValue([{ id: "receipt" }]);
  });
  it("requires a valid key, including after body read", async () => {
    f.verify.mockResolvedValueOnce(null);
    expect((await send(data)).status).toBe(401);
    f.execute.mockResolvedValueOnce([]);
    expect((await send(data)).status).toBe(401);
    expect(f.values).not.toHaveBeenCalled();
  });
  it("rejects tenant overrides and oversize requests", async () => {
    expect((await send({ ...data, organizationId: "two" })).status).toBe(400);
    expect((await send("x".repeat(1025))).status).toBe(413);
    expect(f.phase).not.toHaveBeenCalled();
  });
  it("uses the authenticated workspace and reports duplicates", async () => {
    expect(await (await send(data)).json()).toEqual({
      received: true,
      duplicate: false,
    });
    f.returning.mockResolvedValueOnce([]);
    expect(await (await send(data)).json()).toEqual({
      received: true,
      duplicate: true,
    });
    expect(f.phase.mock.calls[0][0]).toEqual({
      organizationId: "one",
      userId: "actor",
    });
    expect(f.values.mock.calls[0][0].externalId).toBe(`one:${data.id}`);
    f.verify.mockResolvedValueOnce({
      keyId: "key2",
      organizationId: "two",
      userId: "actor2",
    });
    expect(await (await send(data)).json()).toEqual({
      received: true,
      duplicate: false,
    });
    expect(f.values.mock.calls[2][0].externalId).toBe(`two:${data.id}`);
  });
  it("requests retry after a failed ledger write without exposing database details", async () => {
    f.returning.mockRejectedValueOnce(new Error("sensitive database detail"));
    const failed = await send(data);
    expect(failed.status).toBe(503);
    expect(await failed.text()).toBe("");
    expect(f.capture.mock.calls[0][0].message).toBe(
      "webhook_storage_unavailable"
    );
    expect(await (await send(data)).json()).toEqual({
      received: true,
      duplicate: false,
    });
  });
  it("preserves the existing error policy for other webhook providers", async () => {
    f.returning.mockRejectedValue(new Error("unavailable"));
    const event = { provider: "legacy", externalId: data.id };
    expect(await claimWebhookEvent(event)).toBe(true);
    expect(await claimWebhookEvent({ ...event, failClosed: true })).toBe(false);
  });
});
