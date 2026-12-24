import "server-only";

import { randomUUID } from "node:crypto";
import { asSchema, type ToolSet } from "ai";
import { z } from "zod";
import {
  createRouteToolBudget,
  scopeProfiles,
} from "@/lib/ai/agent/route-scope";
import {
  formatOrphansToolResult,
  ORPHANS_TOOLS,
  type OrphansPlannerHistory,
  planOrphansMessage,
} from "@/lib/ai/orphans-planner";
import { platformToolLabels } from "@/lib/ai/platform-cards";
import { createSharedAgentTools } from "@/lib/ai/tools";
import { createOrphansWorkflowAuthority } from "@/lib/ai/tools/orphans-workflow-authority";
import {
  type VerifiedSourceRecord,
  verifiedSourceInput,
} from "@/lib/ai/tools/verified-sources";
import type { getOrphansAgentStore } from "@/lib/db/orphans-agent";
import { safeSourceFailure } from "@/lib/orphans/source-outcome";
import {
  type EventRecord,
  type orphansRequest,
  publicHistory,
  scopedToolName,
} from "./protocol";

type Store = Awaited<ReturnType<typeof getOrphansAgentStore>>;
type Input = z.infer<typeof orphansRequest>;
type ToolName = z.infer<typeof scopedToolName>;
const unavailable = "تعذّر إتمام الطلب. يمكنك المحاولة لاحقًا.";
const approvalTitles = {
  create_or_update_booking: "تأكيد إجراء الحجز",
  trigger_n8n_workflow: "تأكيد الإرسال الخارجي",
};
const needsConsent = (name: ToolName): name is keyof typeof approvalTitles =>
  Object.hasOwn(approvalTitles, name);

function approvalDetails(
  name: keyof typeof approvalTitles,
  input: EventRecord
) {
  if (name === "create_or_update_booking") {
    const fields: [string, unknown][] = [
      ["الإجراء", input.operation === "update" ? "تعديل الحجز" : "إنشاء حجز"],
      ["الخدمة", input.serviceName],
      ["رقم الخدمة", input.serviceId],
      ["رقم الحجز", input.bookingId],
      ["الموعد السابق", input.previousSlotId],
      ["الموعد المطلوب", input.slotId],
      ["البداية", input.startsAt],
      ["النهاية", input.endsAt],
    ];
    return fields.flatMap(([label, value]) =>
      typeof value === "string" ? [{ label, value }] : []
    );
  }
  const payload = z.record(z.string(), z.unknown()).parse(input.payload ?? {});
  const labels: Record<string, string> = {
    recipient: "المستلم",
    message: "النص الكامل",
    subject: "الموضوع",
    channel: "القناة",
  };
  if (
    Object.keys(payload).some(
      (key) =>
        !/^[\p{L}\p{N}_ .-]{1,64}$/u.test(key) ||
        /token|secret|password|authorization|api.?key|signature/i.test(key)
    )
  ) {
    throw new Error("invalid_payload_fields");
  }
  return [
    { label: "سير العمل", value: String(input.workflowId) },
    { label: "النسخة", value: String(input.workflowVersion) },
    ...Object.entries(payload).map(([key, value]) => ({
      label: labels[key] ?? key,
      value: String(value),
    })),
  ];
}

function directoryCard(result: unknown) {
  const list = z
    .object({
      data: z.object({
        services: z.array(z.object({ id: z.string(), kind: z.string() })),
      }),
    })
    .safeParse(result);
  if (list.success) {
    return {
      title: "دليل الخدمات",
      items: list.data.data.services.map((s) => ({
        label: s.kind,
        value: s.id,
      })),
    };
  }
  const servers = z
    .object({ servers: z.array(z.object({ id: z.string() })) })
    .safeParse(result);
  return {
    title: "دليل الموصلات",
    items: servers?.success
      ? servers.data.servers.map((s) => ({
          label: "موصل للقراءة",
          value: s.id,
        }))
      : [],
  };
}

export async function runOrphansRequest(
  body: Input,
  store: Store,
  revalidate: () => Promise<void>,
  emit: (event: EventRecord) => void,
  signal: AbortSignal
) {
  const { sessionId } = body;
  const save = async (event: EventRecord) => {
    await store.append(sessionId, event);
    emit(event);
  };
  await store.start(sessionId);
  const history = await store.history(sessionId);
  if (body.action === "history") {
    emit({ type: "history", events: publicHistory(history) });
    return;
  }
  const scopedTools = createSharedAgentTools({
    routeScope: "/orphansservice",
    userId: store.userId,
    organizationId: store.organizationId,
    chatId: sessionId,
    orphansRunner: store.runner,
    authority: createOrphansWorkflowAuthority(store),
  });
  const tools: ToolSet = scopedTools;
  const budget = createRouteToolBudget("/orphansservice");
  const lang =
    body.action === "message" && !/[\u0600-\u06ff]/u.test(body.text)
      ? "en"
      : "ar";
  async function runTool(name: string, raw: unknown, approvedId?: string) {
    const finish = async (event: EventRecord) => {
      if (!approvedId) {
        return save(event);
      }
      if (await store.settleApproval(sessionId, approvedId, event)) {
        emit({ ...event, approvalId: approvedId });
      }
    };
    if (!budget.take()) {
      await finish({ type: "text", text: "بلغ الطلب حد استدعاءات الأدوات." });
      return;
    }
    await revalidate();
    const key = scopedToolName.parse(name);
    const entry = tools[key];
    const validated = await asSchema(entry.inputSchema).validate?.(raw);
    if (!entry.execute || !validated?.success) {
      await finish({
        type: "text",
        text: "تحقق من تفاصيل الطلب وأعد المحاولة.",
      });
      return;
    }
    const input = z.record(z.string(), z.unknown()).parse(validated.value);
    if (needsConsent(key) && !approvedId) {
      const title = approvalTitles[key];
      const details = approvalDetails(key, input);
      const description =
        key === "create_or_update_booking"
          ? String(input.serviceName)
          : String(input.workflowId);
      const approvalId = await store.propose(
        sessionId,
        key,
        input,
        title,
        description,
        details
      );
      emit({ type: "approval", approvalId, title, description, details });
      return;
    }
    emit({ type: "status", text: platformToolLabels[key][lang] });
    const result = await entry.execute(input, {
      toolCallId: approvedId ?? randomUUID(),
      messages: [],
      abortSignal: signal,
    });
    if (
      !result ||
      typeof result !== "object" ||
      !("ok" in result) ||
      result.ok !== true
    ) {
      await finish({
        type: "text",
        text: approvedId
          ? "لم يُثبت اكتمال الإجراء. راجع سجله قبل أي محاولة أخرى."
          : unavailable,
      });
      return;
    }
    if (
      key === "query_supabase_records" ||
      key === "list_approved_n8n_workflows"
    ) {
      await store.append(sessionId, {
        type: "tool_state",
        tool: key,
        input,
        result,
      });
    }
    const card =
      key === "mcp_client"
        ? directoryCard(result)
        : formatOrphansToolResult(key, input, result, lang);
    await finish({ type: "result", card });
  }
  async function source(input: unknown) {
    if (!budget.take()) {
      await save({ type: "text", text: "بلغ الطلب حد استدعاءات الأدوات." });
      return;
    }
    await revalidate();
    emit({ type: "status", text: "جارِ استرجاع النص الكامل من المصدر..." });
    const args = verifiedSourceInput.parse(input);
    const retrieveTool = scopedTools.retrieve_verified_sources;
    if (!retrieveTool.execute) {
      throw new Error("verified_source_tool_unavailable");
    }
    const fetched = await retrieveTool.execute(args, {
      toolCallId: randomUUID(),
      messages: [],
      abortSignal: signal,
    });
    if (!("ok" in fetched)) {
      throw new Error("unexpected_source_stream");
    }
    if (fetched.ok) {
      // Originals are persisted and rendered verbatim. No model, token budget,
      // transcript compactor or payment layer receives the content.
      const record: VerifiedSourceRecord = fetched.source;
      await save({ type: "source", record });
    } else {
      await save({
        type: "source_outcome",
        provider: args.provider,
        id: args.id,
        language: args.language,
        reason: safeSourceFailure(fetched.code),
      });
    }
  }
  if (body.action === "source") {
    return source(body.source);
  }
  if (body.action === "tool") {
    return runTool(body.tool, body.input);
  }
  if (body.action === "decision") {
    await revalidate();
    const approved = await store.decide(
      sessionId,
      body.approvalId,
      body.approved
    );
    if (approved && body.approved) {
      return runTool(approved.tool, approved.input, body.approvalId);
    }
    const recorded = publicHistory(await store.history(sessionId)).findLast(
      (event) =>
        event.approvalId === body.approvalId && event.type !== "approval"
    );
    emit(
      recorded ?? { type: "text", text: "لا يوجد إجراء معلّق لهذا التأكيد." }
    );
    return;
  }
  await store.append(sessionId, { type: "user", text: body.text });
  const previous: OrphansPlannerHistory[] = history.flatMap((event) => {
    if (event.type !== "tool_state") {
      return [];
    }
    const tool = z.enum(ORPHANS_TOOLS).safeParse(event.tool);
    const input = z.record(z.string(), z.unknown()).safeParse(event.input);
    return tool.success && input.success
      ? [{ tool: tool.data, input: input.data, result: event.result }]
      : [];
  });
  const steps = planOrphansMessage(body.text, previous);
  if (steps.length > scopeProfiles["/orphansservice"].maxSteps) {
    throw new Error("step_limit");
  }
  for (const step of steps) {
    signal.throwIfAborted();
    if (step.type === "source") {
      await source(step.source);
    } else if (step.type === "tool") {
      await runTool(step.tool, step.input);
      if (needsConsent(scopedToolName.parse(step.tool))) {
        break;
      }
    } else {
      await save({ type: "text", text: step.text });
    }
  }
}
