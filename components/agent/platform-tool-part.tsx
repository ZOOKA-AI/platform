import { keyedItems } from "@/components/ui/keyed-items";

("use client");

import type { UseChatHelpers } from "@ai-sdk/react";
import { type ReactNode, useRef, useState } from "react";
import { z } from "zod";
import {
  type PlatformToolName,
  platformToolLabels,
  structuredSummarySchema,
} from "@/lib/ai/platform-cards";
import type { Lang } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/types";

interface Part {
  state?: string;
  approval?: { id: string; approved?: boolean };
  input?: unknown;
  output?: unknown;
}
type Approve = UseChatHelpers<ChatMessage>["addToolApprovalResponse"];
const field = z.string().trim().min(1).max(256);
const bookingDetails = z.object({
  serviceName: field,
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
});
const operation = z.enum(["create", "update"]);
const bookingApproval = bookingDetails.extend({
  operation,
  serviceId: z.uuid(),
  slotId: z.uuid(),
  bookingId: z.uuid().optional(),
  previousSlotId: z.uuid().optional(),
});
const bookingReceipt = z.object({
  ok: z.literal(true),
  operation,
  booking: bookingDetails.extend({ id: field, status: z.literal("confirmed") }),
});
const workflowApproval = z.object({
  workflowId: field,
  workflowVersion: field,
  payload: z
    .record(
      z.string().min(1).max(64),
      z.union([z.string().max(2048), z.boolean(), z.number(), z.null()])
    )
    .refine((payload) => Object.keys(payload).length <= 16)
    .optional(),
});
const summaryResult = z.object({
  success: z.literal(true),
  card: structuredSummarySchema,
});
const recordsResult = z.object({
  ok: z.literal(true),
  table: z.enum(["bookings", "orders", "invoices", "services"]),
  records: z
    .array(
      z.object({
        id: field,
        name: field.optional(),
        serviceName: field.optional(),
        reference: field.optional(),
        status: field.optional(),
      })
    )
    .max(25),
  hasMore: z.boolean(),
});
const searchResult = z.object({
  error: z.literal("knowledge_search_unavailable").optional(),
  results: z
    .array(
      z.object({
        documentId: z.uuid(),
        title: z.string().max(256),
        excerpt: z.string().max(600),
        source: z.enum(["document", "project_document", "knowledge_upload"]),
      })
    )
    .max(8),
});
const workflowReceipt = z.object({
  ok: z.literal(true),
  status: z.literal("accepted"),
  workflowId: field,
});
const workflowCatalog = z.object({
  ok: z.literal(true),
  source: z.literal("workspace_registry"),
  workflows: z.array(z.object({ workflowId: field, workflowVersion: field })),
});
const mcpReceipt = z.discriminatedUnion("source", [
  z.object({
    ok: z.literal(true),
    source: z.literal("registry"),
    servers: z.array(z.object({ id: field })),
  }),
  z.object({ ok: z.literal(true), source: z.literal("mcp") }),
]);
const sensitiveField =
  /pass|secret|token|auth|credent|cookie|api.?key|private.?key|signature|bearer/i;

function Card({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="bg-background max-w-xl min-w-0 space-y-2 rounded-lg border p-3 text-sm break-words">
      <h3 className="font-semibold" dir="auto">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Rows({ items }: { items: { label: string; value: string }[] }) {
  return (
    <dl className="divide-y">
      {keyedItems(items, ({ label }) => label).map(
        ({ item: { label, value }, key }) => (
          <div
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3 py-1.5"
            key={key}
          >
            <dt className="text-muted-foreground">
              <bdi>{label}</bdi>
            </dt>
            <dd className="whitespace-pre-wrap">
              <bdi>{value}</bdi>
            </dd>
          </div>
        )
      )}
    </dl>
  );
}

function bookingRows(booking: z.infer<typeof bookingDetails>, lang: Lang) {
  const ar = lang === "ar";
  const time = new Intl.DateTimeFormat(ar ? "ar" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  return [
    { label: ar ? "الخدمة" : "Service", value: booking.serviceName },
    {
      label: ar ? "البداية (UTC)" : "Start (UTC)",
      value: time.format(new Date(booking.startsAt)),
    },
    {
      label: ar ? "النهاية (UTC)" : "End (UTC)",
      value: time.format(new Date(booking.endsAt)),
    },
  ];
}

export function ExpiredToolApproval({ lang }: { lang: Lang }) {
  return (
    <p
      className="text-muted-foreground rounded-lg border px-3 py-2 text-sm"
      role="status"
    >
      {lang === "ar"
        ? "انتهت صلاحية طلب الموافقة. اطلب الإجراء مرة أخرى."
        : "This approval request expired. Ask for the action again."}
    </p>
  );
}

function ApprovalCard({
  name,
  part,
  lang,
  isReadonly,
  expired,
  respond,
}: {
  name: PlatformToolName;
  part: Part;
  lang: Lang;
  isReadonly: boolean;
  expired: boolean;
  respond: Approve;
}) {
  const ar = lang === "ar";
  const submitted = useRef(false);
  const [decision, setDecision] = useState<"sending" | "error" | null>(null);
  const id = part.approval?.id;
  const expiredStatus = expired ? <ExpiredToolApproval lang={lang} /> : null;
  let title: string;
  let items: { label: string; value: string }[];
  if (name === "create_or_update_booking") {
    const input = bookingApproval.safeParse(part.input);
    if (
      !input.success ||
      (input.data.operation === "update" &&
        (!input.data.bookingId || !input.data.previousSlotId))
    ) {
      return (
        expiredStatus ?? (
          <p role="status">
            {ar
              ? "تفاصيل الحجز غير مكتملة."
              : "Booking details are incomplete."}
          </p>
        )
      );
    }
    title =
      input.data.operation === "create"
        ? ar
          ? "تأكيد إنشاء الحجز"
          : "Confirm new booking"
        : ar
          ? "تأكيد تعديل الحجز"
          : "Confirm booking change";
    items = bookingRows(input.data, lang);
    if (input.data.bookingId) {
      items.push({
        label: ar ? "رقم الحجز" : "Booking ID",
        value: input.data.bookingId,
      });
    }
  } else if (name === "trigger_n8n_workflow") {
    const input = workflowApproval.safeParse(part.input);
    if (!input.success) {
      return (
        expiredStatus ?? (
          <p role="status">
            {ar
              ? "تفاصيل سير العمل غير مكتملة."
              : "Workflow details are incomplete."}
          </p>
        )
      );
    }
    title = ar ? "تأكيد إرسال طلب تشغيل سير العمل" : "Confirm workflow request";
    items = [
      { label: ar ? "سير العمل" : "Workflow", value: input.data.workflowId },
      { label: ar ? "الإصدار" : "Version", value: input.data.workflowVersion },
    ];
    const labels: ReadonlyMap<string, string> = new Map([
      ["channel", ar ? "قناة الإرسال" : "Delivery channel"],
      ["recipient", ar ? "المستلم" : "Recipient"],
      ["message", ar ? "نص الرسالة" : "Message"],
      ["subject", ar ? "الموضوع" : "Subject"],
    ]);
    for (const [label, value] of Object.entries(input.data.payload ?? {})) {
      items.push({
        label: labels.get(label) ?? label,
        value: sensitiveField.test(label)
          ? ar
            ? "قيمة محجوبة"
            : "Hidden value"
          : String(value),
      });
    }
  } else {
    return expiredStatus;
  }
  async function decide(approved: boolean) {
    if (!id || isReadonly || expired || submitted.current) {
      return;
    }
    submitted.current = true;
    setDecision("sending");
    try {
      await respond({ id, approved });
    } catch {
      setDecision("error");
    } finally {
      submitted.current = false;
      setDecision((current) => (current === "sending" ? null : current));
    }
  }
  return (
    <Card title={title}>
      <Rows items={items} />
      {expiredStatus}
      {!isReadonly && !expired && id && (
        <div className="flex flex-wrap gap-2">
          <button
            className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 disabled:opacity-50"
            disabled={decision === "sending"}
            onClick={() => decide(true)}
            type="button"
          >
            {ar ? "موافقة وتنفيذ" : "Approve and run"}
          </button>
          <button
            className="rounded-md border px-3 py-1.5 disabled:opacity-50"
            disabled={decision === "sending"}
            onClick={() => decide(false)}
            type="button"
          >
            {ar ? "رفض" : "Decline"}
          </button>
        </div>
      )}
      {!expired && decision === "error" && (
        <p role="alert">
          {ar
            ? "تعذّر إرسال القرار. أعد المحاولة."
            : "Your decision could not be sent. Try again."}
        </p>
      )}
    </Card>
  );
}

function ToolResult({
  name,
  output,
  lang,
}: {
  name: PlatformToolName;
  output: unknown;
  lang: Lang;
}) {
  const ar = lang === "ar";
  if (name === "present_structured_summary") {
    const parsed = summaryResult.safeParse(output);
    if (parsed.success) {
      const { title, items, nextStepNote, kind } = parsed.data.card;
      return (
        <Card title={title}>
          {kind === "pricing_table" ? (
            <table className="w-full text-start">
              <tbody>
                {keyedItems(items, ({ label }) => label).map(
                  ({ item: { label, value }, key }) => (
                    <tr className="border-b" key={key}>
                      <th
                        className="py-1.5 pe-3 text-start font-medium"
                        scope="row"
                      >
                        <bdi>{label}</bdi>
                      </th>
                      <td>
                        <bdi>{value}</bdi>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          ) : (
            <Rows items={items} />
          )}
          {nextStepNote && (
            <p className="text-muted-foreground" dir="auto">
              {nextStepNote}
            </p>
          )}
        </Card>
      );
    }
  }
  if (name === "create_or_update_booking") {
    const parsed = bookingReceipt.safeParse(output);
    if (parsed.success) {
      const { booking, operation } = parsed.data;
      const title =
        operation === "create"
          ? ar
            ? "تأكيد الحجز"
            : "Booking confirmed"
          : ar
            ? "تم تعديل الحجز"
            : "Booking updated";
      return (
        <Card title={title}>
          <Rows
            items={[
              ...bookingRows(booking, lang),
              { label: ar ? "رقم الحجز" : "Booking ID", value: booking.id },
            ]}
          />
        </Card>
      );
    }
  }
  if (name === "trigger_n8n_workflow") {
    const parsed = workflowReceipt.safeParse(output);
    if (parsed.success) {
      return (
        <Card
          title={
            ar ? "تم قبول طلب تشغيل سير العمل" : "Workflow request accepted"
          }
        >
          <bdi>{parsed.data.workflowId}</bdi>
        </Card>
      );
    }
  }
  if (name === "query_supabase_records") {
    const parsed = recordsResult.safeParse(output);
    if (parsed.success) {
      const labels = {
        bookings: ar ? "الحجوزات" : "Bookings",
        orders: ar ? "الطلبات" : "Orders",
        invoices: ar ? "الفواتير" : "Invoices",
        services: ar ? "الخدمات" : "Services",
      };
      const { table, records, hasMore } = parsed.data;
      return (
        <Card title={labels[table]}>
          <p>
            {ar ? "عدد السجلات المسترجعة" : "Records returned"} ·{" "}
            {records.length}
          </p>
          {records.length > 0 && (
            <ul className="list-inside list-disc">
              {records.map((record) => (
                <li key={record.id}>
                  <bdi>
                    {record.reference ??
                      record.name ??
                      record.serviceName ??
                      record.id}
                  </bdi>
                </li>
              ))}
            </ul>
          )}
          {hasMore && (
            <p className="text-muted-foreground">
              {ar ? "توجد سجلات أخرى." : "More records are available."}
            </p>
          )}
        </Card>
      );
    }
  }
  if (name === "search_knowledge_base") {
    const parsed = searchResult.safeParse(output);
    if (parsed.success) {
      return (
        <Card
          title={ar ? "نتائج البحث في المعرفة" : "Knowledge search results"}
        >
          {parsed.data.error ? (
            <p>
              {ar
                ? "البحث في المعرفة غير متاح حاليًا. حاول مرة أخرى."
                : "Knowledge search is currently unavailable. Try again."}
            </p>
          ) : parsed.data.results.length === 0 ? (
            <p>{ar ? "لا توجد نتائج مطابقة." : "No matching documents."}</p>
          ) : (
            <ul className="space-y-2">
              {keyedItems(parsed.data.results.slice(0, 10), (hit) =>
                JSON.stringify([hit.source, hit.documentId])
              ).map(({ item: hit, key }) => (
                <li key={key}>
                  <a
                    className="font-medium underline"
                    dir="auto"
                    href={
                      hit.source === "project_document"
                        ? `/workspace/documents/${hit.documentId}`
                        : hit.source === "knowledge_upload"
                          ? `/api/workspace/knowledge/${hit.documentId}`
                          : `/api/document?id=${hit.documentId}`
                    }
                  >
                    {hit.title || (ar ? "فتح المصدر" : "Open source")}
                  </a>
                  <p className="text-muted-foreground" dir="auto">
                    {hit.excerpt.slice(0, 500)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      );
    }
  }
  if (name === "list_approved_n8n_workflows") {
    const parsed = workflowCatalog.safeParse(output);
    if (parsed.success) {
      return (
        <Card title={ar ? "مسارات العمل المعتمدة" : "Approved workflows"}>
          {parsed.data.workflows.length > 0 ? (
            <Rows
              items={parsed.data.workflows.map(
                ({ workflowId, workflowVersion }) => ({
                  label: workflowId,
                  value: workflowVersion,
                })
              )}
            />
          ) : (
            <p>{ar ? "لا توجد مسارات مسجلة." : "No workflows are enrolled."}</p>
          )}
        </Card>
      );
    }
  }
  if (name === "mcp_client") {
    const parsed = mcpReceipt.safeParse(output);
    if (parsed.success && parsed.data.source === "registry") {
      return (
        <Card title={ar ? "الموصلات المسجلة" : "Registered connectors"}>
          <ul>
            {parsed.data.servers.map(({ id }) => (
              <li key={id}>
                <bdi>{id}</bdi>
              </li>
            ))}
          </ul>
        </Card>
      );
    }
    if (parsed.success) {
      return (
        <p>
          {ar ? "اكتملت قراءة بيانات الموصل." : "Connector read completed."}
        </p>
      );
    }
  }
  return (
    <p role="status">
      {ar
        ? "تعذّر تأكيد نتيجة هذه الخطوة."
        : "The outcome of this step could not be confirmed."}
    </p>
  );
}

export function PlatformToolPart({
  name,
  part,
  lang,
  isLoading,
  isReadonly,
  approvalExpired = false,
  respond,
}: {
  name: PlatformToolName;
  part: Part;
  lang: Lang;
  isLoading: boolean;
  isReadonly: boolean;
  approvalExpired?: boolean;
  respond: Approve;
}) {
  const ar = lang === "ar";
  let content: ReactNode;
  if (part.state === "approval-requested") {
    content = (
      <ApprovalCard
        expired={approvalExpired}
        isReadonly={isReadonly}
        lang={lang}
        name={name}
        part={part}
        respond={respond}
      />
    );
  } else if (
    part.state === "output-denied" ||
    (part.state === "approval-responded" && part.approval?.approved === false)
  ) {
    content = (
      <p className="text-muted-foreground text-sm" role="status">
        {ar ? "تم رفض الطلب." : "Request declined."}
      </p>
    );
  } else if (part.state === "output-error") {
    content = (
      <p className="text-muted-foreground text-sm" role="status">
        {ar ? "تعذّر إكمال هذه الخطوة." : "This step could not be completed."}
      </p>
    );
  } else if (part.state === "output-available") {
    content = <ToolResult lang={lang} name={name} output={part.output} />;
  } else if (
    isLoading &&
    ["input-streaming", "input-available", "approval-responded"].includes(
      part.state ?? ""
    )
  ) {
    content = (
      <span
        className="bg-muted text-muted-foreground inline-flex rounded-full px-2.5 py-1 text-xs"
        role="status"
      >
        {platformToolLabels[name][lang]}…
      </span>
    );
  } else if (part.state === "approval-responded" && part.approval?.approved) {
    content = (
      <p className="text-muted-foreground text-sm">
        {ar
          ? "تمت الموافقة. نتيجة التنفيذ لم تصل بعد."
          : "Approved. The execution result has not arrived yet."}
      </p>
    );
  } else {
    return null;
  }
  return (
    <div dir={ar ? "rtl" : "ltr"} lang={lang}>
      {content}
    </div>
  );
}
