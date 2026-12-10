import { z } from "zod";

const text = (maximum: number) => z.string().trim().min(1).max(maximum);

export const structuredSummarySchema = z.strictObject({
  kind: z.enum(["data_summary", "pricing_table"]).optional(),
  title: text(160),
  items: z
    .array(z.strictObject({ label: text(120), value: text(600) }))
    .min(1)
    .max(20),
  nextStepNote: text(360).optional(),
});

export const platformToolLabels = {
  query_supabase_records: {
    ar: "الاستعلام عن سجلات الحساب",
    en: "Checking account records",
  },
  create_or_update_booking: {
    ar: "معالجة الحجز",
    en: "Processing the booking",
  },
  list_approved_n8n_workflows: {
    ar: "عرض مسارات العمل المعتمدة",
    en: "Listing approved workflows",
  },
  trigger_n8n_workflow: {
    ar: "إرسال طلب تشغيل سير العمل",
    en: "Sending the workflow request",
  },
  search_knowledge_base: {
    ar: "البحث في قاعدة المعرفة",
    en: "Searching the knowledge base",
  },
  present_structured_summary: {
    ar: "إعداد الملخص",
    en: "Preparing the summary",
  },
  mcp_client: { ar: "قراءة بيانات الموصل", en: "Reading connector data" },
} as const;

export type PlatformToolName = keyof typeof platformToolLabels;

export function isPlatformToolName(name: unknown): name is PlatformToolName {
  return typeof name === "string" && Object.hasOwn(platformToolLabels, name);
}

export function platformToolFromPart(part: {
  type: string;
  toolName?: string;
}) {
  const name =
    part.type === "dynamic-tool"
      ? part.toolName
      : part.type.startsWith("tool-")
        ? part.type.slice(5)
        : undefined;
  return isPlatformToolName(name) ? name : undefined;
}
