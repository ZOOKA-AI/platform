import { createHash, createHmac, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => vi.fn());
const booking = vi.hoisted(() => vi.fn());
const source = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/orphans-agent", () => ({ getOrphansAgentStore: database }));
vi.mock("@/lib/ai/tools/orphans-workflow-authority", () => ({
  createOrphansWorkflowAuthority: () => ({}),
}));
vi.mock("@/lib/ai/tools", async () => {
  const { tool } = await import("ai");
  const { z } = await import("zod");
  return {
    createSharedAgentTools: () => ({
      retrieve_verified_sources: tool({
        inputSchema: z.object({}),
        execute: source,
      }),
      create_or_update_booking: tool({
        inputSchema: z.strictObject({
          serviceName: z.string(),
          operation: z.literal("create"),
          startsAt: z.string(),
          endsAt: z.string(),
        }),
        needsApproval: true,
        execute: booking,
      }),
    }),
  };
});

import { POST } from "@/app/api/orphans-agent/route";

const sessionId = randomUUID();
const approvalId = randomUUID();
const member = "65abcdef0123456789abcdef";
const key = "synthetic-validation-only-bridge-fixture-key";
const input = {
  serviceName: "جلسة متابعة",
  operation: "create",
  startsAt: "2031-03-01T08:00Z",
  endsAt: "2031-03-01T09:00Z",
};
const events: Record<string, unknown>[] = [];
let pending: { tool: string; input: typeof input } | null;
let store: ReturnType<typeof makeStore>;
function makeStore() {
  return {
    userId: randomUUID(),
    organizationId: randomUUID(),
    runner: {},
    start: vi.fn(),
    history: () => Promise.resolve([...events]),
    append: vi.fn(async (_id: string, event: Record<string, unknown>) => {
      events.push(event);
    }),
    propose: vi.fn(
      async (
        _id: string,
        tool: string,
        params: typeof input,
        title: string,
        description: string,
        details: unknown
      ) => {
        events.push({
          type: "approval",
          approvalId,
          title,
          description,
          details,
        });
        pending = { tool, input: params };
        return approvalId;
      }
    ),
    settleApproval: vi.fn(
      async (_id: string, key: string, event: Record<string, unknown>) => {
        events.push({ ...event, approvalId: key });
        return true;
      }
    ),
    decide: vi.fn(async (_id: string, id: string, yes: boolean) => {
      if (id !== approvalId) {
        return null;
      }
      const claim = pending;
      if (claim) {
        events.push({ type: "decided", approvalId: id, approved: yes });
      }
      if (claim && yes) {
        events.push({ type: "execution_unconfirmed", approvalId: id });
      }
      pending = null;
      return yes ? claim : null;
    }),
  };
}
function request(body: Record<string, unknown>, sign = true) {
  const raw = JSON.stringify({ sessionId, ...body });
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const payload = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      iss: "zekr-base44",
      app: "692235dc089d5988e8a95db7",
      scope: "/orphansservice",
      aud: "zooka-orphans-agent",
      sub: member,
      iat: now,
      exp: now + 50,
      body_sha256: createHash("sha256").update(raw).digest("hex"),
    }),
  ].join(".");
  const signature = createHmac("sha256", key)
    .update(payload)
    .digest("base64url");
  return new Request("https://zooka-ai.com/api/orphans-agent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(sign ? { Authorization: `Bearer ${payload}.${signature}` } : {}),
    },
    body: raw,
  });
}
async function send(body: Record<string, unknown>) {
  const result = await POST(request(body));
  if (result.status !== 200) {
    throw new Error(`expected status 200, received ${result.status}`);
  }
  return (await result.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ORPHANS_AGENT_BRIDGE_SECRET", key);
  store = makeStore();
  database.mockResolvedValue(store);
  pending = null;
  events.length = 0;
  booking.mockResolvedValue({
    ok: true,
    booking: { id: randomUUID(), status: "confirmed" },
  });
});

describe("the scoped Next route", () => {
  it("refuses missing authorization, a forged scope and a model-selected confirmation flag before execution", async () => {
    expect((await POST(request({ action: "history" }, false))).status).toBe(
      401
    );
    expect(
      (await POST(request({ action: "history", routePath: "/" }))).status
    ).toBe(400);
    expect(
      (
        await POST(
          request({
            action: "decision",
            approved: true,
            approvalId,
            tool: "create_or_update_booking",
            input,
          })
        )
      ).status
    ).toBe(400);
    expect(database).not.toHaveBeenCalled();
    await send({
      action: "tool",
      tool: "create_or_update_booking",
      input: { ...input, requiresConfirmation: false },
    });
    expect(store.propose).not.toHaveBeenCalled();
    expect(booking).not.toHaveBeenCalled();
  });
  it("streams a reviewable proposal and only executes immutable claimed input once", async () => {
    const proposal = await send({
      action: "tool",
      tool: "create_or_update_booking",
      input,
    });
    expect(proposal).toContainEqual(
      expect.objectContaining({
        type: "approval",
        approvalId,
        description: expect.stringContaining(input.serviceName),
      })
    );
    expect(booking).not.toHaveBeenCalled();
    const completed = await send({
      action: "decision",
      approved: true,
      approvalId,
    });
    expect(completed.map((e) => e.type)).toEqual(["status", "result", "done"]);
    await send({ action: "decision", approved: true, approvalId });
    expect(booking).toHaveBeenCalledTimes(1);
    expect(booking.mock.calls[0][0]).toEqual(input);
    expect(
      (await send({ action: "history" }))[0].events.some(
        (e: Record<string, unknown>) => e.type === "approval"
      )
    ).toBe(false);
  });
  it("keeps cancellation final and refuses to run if membership changes before dispatch", async () => {
    await send({ action: "tool", tool: "create_or_update_booking", input });
    await send({ action: "decision", approved: false, approvalId });
    await send({ action: "decision", approved: true, approvalId });
    database
      .mockResolvedValueOnce(store)
      .mockResolvedValueOnce({ ...store, userId: randomUUID() });
    expect(
      (
        await send({ action: "tool", tool: "create_or_update_booking", input })
      ).map((e) => e.type)
    ).toEqual(["error", "done"]);
    expect(booking).not.toHaveBeenCalled();
  });
  it.each([
    ["display_rights_unverified", "display_rights_unverified"],
    ["source_not_found", "source_not_found"],
    ["source_incomplete", "source_incomplete"],
    ["unsupported_translation", "unsupported_translation"],
    ["source_unavailable", "source_unavailable"],
    ["private backend exception", "source_unavailable"],
  ])(
    "persists and replays the safe source outcome for %s",
    async (code, reason) => {
      source.mockResolvedValue({
        ok: false,
        code,
        error: "internal diagnostic",
      });
      const item = { provider: "hadeethenc", id: "123", language: "ar" };
      const output = await send({ action: "source", source: item });
      const outcome = { type: "source_outcome", ...item, reason };
      expect(output.map((event) => event.type)).toEqual([
        "status",
        "source_outcome",
        "done",
      ]);
      expect(output[1]).toEqual(outcome);
      expect(events).toEqual([outcome]);
      expect((await send({ action: "history" }))[0].events).toEqual([outcome]);
    }
  );
  it("streams the source body byte-for-byte and persists the same record for reopening", async () => {
    const record = {
      provider: "quranenc",
      text: "  نصٌّ\nبفاصل  ",
      footnotes: " (١) ",
      version: "fixture",
      attribution: { publisher: "Fixture" },
      exactText: true,
    };
    source.mockResolvedValue({ ok: true, source: record });
    const output = await send({
      action: "source",
      source: { provider: "quranenc", id: "1:1", language: "en" },
    });
    expect(output.map((e) => e.type)).toEqual(["status", "source", "done"]);
    expect(
      Buffer.from(output[1].record.text).equals(Buffer.from(record.text))
    ).toBe(true);
    expect((await send({ action: "history" }))[0].events).toEqual([
      { type: "source", record },
    ]);
  });
});
