import { expect, test, vi } from "vitest";
import { z } from "zod";
import {
  type AgentBinding,
  assertBinding,
  compactScopedHistory,
} from "@/lib/ai/agent/route-scope";
import {
  decisionInput,
  notificationInput,
  recordsInput,
  sourceInput,
} from "@/lib/ai/tools/scoped-contracts";
import {
  createScopedServiceTools,
  decideScopedAction,
  type ScopedContext,
} from "@/lib/ai/tools/scoped-services";
import { callApprovedMcpRead } from "@/lib/mcp/scoped-adapter";
import { requireTestMethod } from "./require-test-fixture";

const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
const b: AgentBinding = {
  routeScope: "/orphansservice",
  organizationId: id,
  userId: id,
  sessionId: id,
};
const setup = () => {
  const events: unknown[] = [];
  const repository = {
    query: vi.fn(async () => [] as unknown),
    availableSlots: vi.fn(async () => []),
    checkSlot: vi.fn(async () => ({
      id,
      serviceId: id,
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 7_200_000).toISOString(),
    })),
    prepare: vi.fn(async (binding, action) => ({
      binding,
      action,
      actionId: id,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    })),
    decide: vi.fn(async () => ({ status: "completed" })),
  };
  const ctx: ScopedContext = {
    binding: b,
    reauthenticate: async () => b,
    repository,
    publish: (e) => events.push(e),
    retrieveSource: async () => ({
      source: "HadeethEnc.com",
      title: "Original",
      url: "https://hadeethenc.com/ar/browse/hadith/2962",
      sections: ["VERBATIM ONLY"],
    }),
  };
  return { ctx, repository, events };
};
const opts = { toolCallId: "t", messages: [] };
test("deny cross-scope and cross-user binding", () => {
  expect(() => assertBinding(b, { ...b, routeScope: "/" })).toThrow();
  expect(() => assertBinding(b, { ...b, userId: other })).toThrow();
  expect(() => assertBinding(b, { ...b, organizationId: other })).toThrow();
});
test("strict action input has no confirmation bypass, arbitrary table or URLs", () => {
  expect(recordsInput.safeParse({ table: "orphans" }).success).toBe(false);
  expect(
    notificationInput.safeParse({
      workflowEvent: "booking_notification",
      bookingId: id,
      requiresConfirmation: false,
    }).success
  ).toBe(false);
  expect(
    decisionInput.safeParse({ actionId: id, decision: "confirm", payload: {} })
      .success
  ).toBe(false);
  expect(
    sourceInput.safeParse({
      provider: "quranenc",
      key: "../x",
      surah: 1,
      ayah: 1,
    }).success
  ).toBe(false);
});
test("protected text goes to UI only; five calls maximum", async () => {
  const { ctx, events } = setup();
  const t = createScopedServiceTools(ctx);
  const r = await requireTestMethod(t.retrieve_verified_sources, "execute")(
    { provider: "hadeethenc", language: "ar", id: "2962" },
    opts
  );
  expect(JSON.stringify(r)).not.toContain("VERBATIM ONLY");
  expect(JSON.stringify(events)).toContain("VERBATIM ONLY");
  for (let i = 0; i < 4; i++) {
    await requireTestMethod(t.search_knowledge_base, "execute")(
      { limit: 5 },
      opts
    );
  }
  expect(
    await requireTestMethod(t.search_knowledge_base, "execute")(
      { limit: 5 },
      opts
    )
  ).toMatchObject({ status: "stopped" });
  expect(
    compactScopedHistory([
      { role: "assistant", kind: "protected-source", text: "VERBATIM ONLY" },
    ]).recent
  ).toEqual([]);
});
test("booking is only prepared; separate user decision required", async () => {
  const { ctx, repository } = setup();
  const t = createScopedServiceTools(ctx);
  expect(
    await requireTestMethod(t.create_or_update_booking, "execute")(
      { slotId: id },
      opts
    )
  ).toMatchObject({ status: "confirmation_required" });
  expect(repository.prepare).toHaveBeenCalledOnce();
  expect(repository.decide).not.toHaveBeenCalled();
  expect(
    await requireTestMethod(t.create_or_update_booking, "execute")(
      { slotId: id },
      opts
    )
  ).toMatchObject({ status: "stopped" });
  await decideScopedAction(ctx, { actionId: id, decision: "confirm" });
  expect(repository.decide).toHaveBeenCalledOnce();
});
test("foreign record and expired auth fail closed", async () => {
  const { ctx, repository, events } = setup();
  repository.query.mockResolvedValueOnce([
    {
      owner: {
        routeScope: "/orphansservice",
        organizationId: id,
        userId: other,
      },
      id,
      status: "scheduled",
      createdAt: new Date().toISOString(),
    },
  ]);
  expect(
    await requireTestMethod(
      createScopedServiceTools(ctx).query_supabase_records,
      "execute"
    )({ table: "bookings", limit: 5 }, opts)
  ).toMatchObject({ status: "failed" });
  expect(JSON.stringify(events)).not.toContain(other);
  ctx.reauthenticate = async () => ({ ...b, sessionId: other });
  expect(
    await requireTestMethod(
      createScopedServiceTools(ctx).search_knowledge_base,
      "execute"
    )({ limit: 5 }, opts)
  ).toMatchObject({ status: "failed" });
});
test("MCP adapter only calls approved scope and validates output", async () => {
  const callRead = vi.fn(async () => ({ ok: true }));
  const config = {
    scope: "orphansservice" as never,
    serverId: "calendar",
    toolName: "list",
    input: z.object({}).strict(),
    output: z.object({ ok: z.boolean() }).strict(),
    readOnly: true as const,
  };
  await expect(
    callApprovedMcpRead(
      config,
      { binding: b, reauthenticate: async () => b, transport: { callRead } },
      {}
    )
  ).rejects.toThrow();
  expect(callRead).not.toHaveBeenCalled();
  await expect(
    callApprovedMcpRead(
      { ...config, scope: "/orphansservice" },
      { binding: b, reauthenticate: async () => b, transport: { callRead } },
      {}
    )
  ).resolves.toEqual({ ok: true });
});

test("does not emit a private card when authorization changes during a read", async () => {
  const { ctx, repository, events } = setup();
  let checks = 0;
  ctx.reauthenticate = async () =>
    ++checks === 1 ? b : { ...b, sessionId: other };
  repository.query.mockResolvedValueOnce([
    {
      owner: {
        routeScope: b.routeScope,
        organizationId: b.organizationId,
        userId: b.userId,
      },
      id,
      status: "scheduled",
      createdAt: new Date().toISOString(),
    },
  ]);
  expect(
    await requireTestMethod(
      createScopedServiceTools(ctx).query_supabase_records,
      "execute"
    )({ table: "bookings", limit: 5 }, opts)
  ).toMatchObject({ status: "failed" });
  expect(repository.query).toHaveBeenCalledOnce();
  expect(JSON.stringify(events)).not.toContain('"type":"card"');
});
test("publisher failure before work does not read or wedge the tool", async () => {
  const { ctx, repository } = setup();
  const publish = ctx.publish;
  ctx.publish = () => {
    throw new Error("stream closed");
  };
  const t = createScopedServiceTools(ctx);
  expect(
    await requireTestMethod(t.search_knowledge_base, "execute")(
      { limit: 5 },
      opts
    )
  ).toMatchObject({ status: "failed" });
  expect(repository.query).not.toHaveBeenCalled();
  ctx.publish = publish;
  expect(
    await requireTestMethod(t.search_knowledge_base, "execute")(
      { limit: 5 },
      opts
    )
  ).toMatchObject({ status: "displayed" });
  expect(repository.query).toHaveBeenCalledOnce();
});
test("MCP read rejects results after a binding change during transport", async () => {
  let checks = 0;
  const callRead = vi.fn(async () => ({ ok: true }));
  const config = {
    scope: "/orphansservice" as const,
    serverId: "calendar",
    toolName: "list",
    input: z.object({}).strict(),
    output: z.object({ ok: z.boolean() }).strict(),
    readOnly: true as const,
  };
  await expect(
    callApprovedMcpRead(
      config,
      {
        binding: b,
        reauthenticate: async () =>
          ++checks === 1 ? b : { ...b, sessionId: other },
        transport: { callRead },
      },
      {}
    )
  ).rejects.toThrow();
  expect(callRead).toHaveBeenCalledOnce();
});
