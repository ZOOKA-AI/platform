import { tool } from "ai";
import type { z } from "zod";
import {
  type AgentBinding,
  assertBinding,
  bindingSchema,
  scopeProfiles,
} from "@/lib/ai/agent/route-scope";
import {
  type Action,
  actionInput,
  bookingInput,
  type Card,
  decisionInput,
  decisionResult,
  knowledgeInput,
  notificationInput,
  ownedRows,
  proposalSchema,
  recordsInput,
  type ScopeEvent,
  type SourceCard,
  type SourceInput,
  serviceRows,
  slotRow,
  slotRows,
  slotsInput,
  sourceCardSchema,
  sourceInput,
  summaryInput,
} from "./scoped-contracts";

export interface ScopedRepository {
  // Implementation must enforce RLS + scope on each query, not just filter returned rows.
  query(
    binding: AgentBinding,
    input: z.infer<typeof recordsInput>
  ): Promise<unknown>;
  availableSlots(binding: AgentBinding, serviceId: string): Promise<unknown>;
  checkSlot(
    binding: AgentBinding,
    input: z.infer<typeof bookingInput>
  ): Promise<unknown>;
  // Only creates an immutable pending action. No external effects.
  prepare(binding: AgentBinding, action: Action): Promise<unknown>;
  // Atomically claims exact pending unexpired action; repeat/cross-owner denied.
  decide(
    binding: AgentBinding,
    input: z.infer<typeof decisionInput>
  ): Promise<unknown>;
}
export interface ScopedContext {
  binding: AgentBinding;
  reauthenticate: () => Promise<unknown>;
  repository: ScopedRepository;
  publish: (event: ScopeEvent) => void;
  retrieveSource: (input: SourceInput) => Promise<SourceCard>;
}
const verify = async (
  ctx: ScopedContext,
  expected: AgentBinding = ctx.binding
) => assertBinding(expected, await ctx.reauthenticate());
async function records(
  ctx: ScopedContext,
  b: AgentBinding,
  input: z.infer<typeof recordsInput>
) {
  const raw = await ctx.repository.query(b, input);
  if (input.table === "services") {
    return serviceRows.parse(raw).slice(0, input.limit);
  }
  const rows = ownedRows.parse(raw);
  for (const row of rows) {
    const o = row.owner;
    if (
      o.routeScope !== b.routeScope ||
      o.userId !== b.userId ||
      o.organizationId !== b.organizationId
    ) {
      throw new Error("record_scope_mismatch");
    }
  }
  return rows.slice(0, input.limit).map(({ owner: _, ...row }) => row);
}
async function propose(
  ctx: ScopedContext,
  b: AgentBinding,
  raw: Action
): Promise<Card> {
  const action = actionInput.parse(raw);
  let details: Record<string, string>;
  if (action.kind === "booking") {
    const slot = slotRow.parse(await ctx.repository.checkSlot(b, action.input));
    if (
      slot.id !== action.input.slotId ||
      Date.parse(slot.startsAt) <= Date.now()
    ) {
      throw new Error("unavailable");
    }
    details = { الموعد: slot.id, البداية: slot.startsAt, النهاية: slot.endsAt };
    if (action.input.bookingId) {
      details["الطلب المراد تعديله"] = action.input.bookingId;
    }
  } else {
    const list = await records(ctx, b, { table: "bookings", limit: 20 });
    if (!list.some((row) => row.id === action.input.bookingId)) {
      throw new Error("unavailable");
    }
    details = {
      الطلب: action.input.bookingId,
      "نوع الإشعار":
        action.input.workflowEvent === "booking_notification"
          ? "إشعار الموعد"
          : "متابعة الطلب",
    };
  }
  const p = proposalSchema.parse(await ctx.repository.prepare(b, action));
  assertBinding(b, p.binding);
  if (JSON.stringify(p.action) !== JSON.stringify(action)) {
    throw new Error("action_changed");
  }
  const ttl = Date.parse(p.expiresAt) - Date.now();
  if (ttl <= 0 || ttl > 600_000) {
    throw new Error("invalid_expiry");
  }
  return {
    kind: "confirmation",
    title: action.kind === "booking" ? "تأكيد الموعد" : "تأكيد الإشعار الخارجي",
    actionId: p.actionId,
    expiresAt: p.expiresAt,
    details,
  };
}
// Called only from a separate authenticated human-confirmation API. Not a model tool.
export async function decideScopedAction(ctx: ScopedContext, raw: unknown) {
  const input = decisionInput.parse(raw);
  const b = await verify(ctx);
  return decisionResult.parse(await ctx.repository.decide(b, input));
}
export function createScopedServiceTools(ctx: ScopedContext) {
  const binding = bindingSchema.parse(ctx.binding);
  const profile = scopeProfiles[binding.routeScope];
  if (!profile) {
    throw new Error("unknown_scope");
  }
  let calls = 0;
  let pending = false;
  let running = false;
  const wrap =
    <T>(
      schema: z.ZodType<T>,
      label: string,
      work: (v: T, b: AgentBinding) => Promise<Card>
    ) =>
    async (raw: unknown) => {
      if (calls >= profile.maxToolCalls || pending || running) {
        return {
          status: "stopped",
          message: "أكمل التأكيد أو ابدأ طلبًا جديدًا.",
        };
      }
      calls++;
      running = true;
      const id = crypto.randomUUID();
      let statusStarted = false;
      try {
        const b = await verify(ctx, binding),
          v = schema.parse(raw);
        ctx.publish({ type: "status", id, label, active: true });
        statusStarted = true;
        const card = await work(v, b);
        if (card.kind === "confirmation") {
          pending = true;
        }
        // Revalidate the original binding before emitting any awaited result.
        await verify(ctx, binding);
        ctx.publish({ type: "card", card });
        // Private data and verbatim publisher content must not become model tool results.
        // Only public service/slot identifiers may guide the next administrative step.
        const publicRefs =
          card.kind === "records" &&
          ["الخدمات المتاحة", "المواعيد المتاحة", "دليل الخدمات"].includes(
            card.title
          )
            ? card.records.map((x) => ({ id: x.id }))
            : undefined;
        return {
          status:
            card.kind === "confirmation"
              ? "confirmation_required"
              : "displayed",
          message:
            card.kind === "confirmation"
              ? "انتظر تأكيد المستخدم."
              : "النتيجة في بطاقة مستقلة.",
          ...(publicRefs ? { publicRefs } : {}),
        };
      } catch {
        return { status: "failed", message: "تعذر إتمام الخطوة." };
      } finally {
        running = false;
        if (statusStarted) {
          try {
            ctx.publish({ type: "status", id, label, active: false });
          } catch {
            /* Closed stream. */
          }
        }
      }
    };
  return {
    query_supabase_records: tool({
      description: "عرض سجلات صاحب الحساب أو دليل الخدمات فقط.",
      inputSchema: recordsInput,
      execute: wrap(recordsInput, "جارٍ التحقق من البيانات…", async (v, b) => ({
        kind: "records",
        title: v.table === "services" ? "الخدمات المتاحة" : "سجلات حسابك",
        records: await records(ctx, b, v),
      })),
    }),
    list_available_slots: tool({
      description: "استرجاع المواعيد المتاحة لخدمة محددة.",
      inputSchema: slotsInput,
      execute: wrap(slotsInput, "جارٍ التحقق من المواعيد…", async (v, b) => {
        const rows = slotRows.parse(
          await ctx.repository.availableSlots(b, v.serviceId)
        );
        if (rows.some((x) => x.serviceId !== v.serviceId)) {
          throw new Error("wrong_service");
        }
        return {
          kind: "records",
          title: "المواعيد المتاحة",
          records: rows.filter((x) => Date.parse(x.startsAt) > Date.now()),
        };
      }),
    }),
    create_or_update_booking: tool({
      description: "تجهيز موعد؛ لا ينفذ الحجز قبل تأكيد المستخدم.",
      inputSchema: bookingInput,
      execute: wrap(bookingInput, "جارٍ تجهيز الموعد…", (v, b) =>
        propose(ctx, b, { kind: "booking", input: v })
      ),
    }),
    trigger_n8n_workflow: tool({
      description: "تجهيز إشعار مرتبط بالطلب، ولا يرسل قبل التأكيد.",
      inputSchema: notificationInput,
      execute: wrap(notificationInput, "جارٍ تجهيز الإشعار…", (v, b) =>
        propose(ctx, b, { kind: "notification", input: v })
      ),
    }),
    search_knowledge_base: tool({
      description: "عرض دليل الخدمات المنشور.",
      inputSchema: knowledgeInput,
      execute: wrap(
        knowledgeInput,
        "جارٍ البحث في دليل الخدمات…",
        async (v, b) => ({
          kind: "records",
          title: "دليل الخدمات",
          records: await records(ctx, b, { table: "services", limit: v.limit }),
        })
      ),
    }),
    retrieve_verified_sources: tool({
      description:
        "استرجاع مرجع أصلي وإظهاره في بطاقة خارج النموذج دون معالجة.",
      inputSchema: sourceInput,
      execute: wrap(sourceInput, "جارٍ البحث في المصدر…", async (v) => ({
        kind: "source",
        title: "المصدر الأصلي",
        source: sourceCardSchema.parse(await ctx.retrieveSource(v)),
      })),
    }),
    present_structured_summary: tool({
      description: "عرض مقترح إداري فقط؛ لا تعد صياغة نصوص الشركاء.",
      inputSchema: summaryInput,
      execute: wrap(summaryInput, "جارٍ تنظيم الخطوات…", async (v) => ({
        kind: "summary",
        title: "مقترح إداري",
        items: v.items.map((i) => ({
          label: i.label === "request" ? "الطلب" : "الخطوة التالية",
          value: i.value,
        })),
      })),
    }),
  };
}
