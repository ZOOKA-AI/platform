import { z } from "zod";

const reason = z.enum([
  "invalid_request",
  "source_not_found",
  "source_unavailable",
  "source_incomplete",
  "unsupported_translation",
  "display_rights_unverified",
]);
export type SourceFailureCode = z.infer<typeof reason>;
export const sourceOutcome = z.object({
  type: z.literal("source_outcome"),
  provider: z.enum(["quranenc", "hadeethenc", "islamhouse"]),
  id: z.string().min(1).max(32),
  language: z.string().min(1).max(16),
  reason,
});

const labels: Record<SourceFailureCode, { ar: string; en: string }> = {
  invalid_request: {
    ar: "تحقّق من معرّف المادة واللغة المطلوبة.",
    en: "Check the source ID and requested language.",
  },
  source_not_found: {
    ar: "لم يجد المصدر الرسمي هذه المادة.",
    en: "The publisher could not find this item.",
  },
  source_unavailable: {
    ar: "تعذّر الوصول إلى المادة من مصدرها الرسمي.",
    en: "The item could not be retrieved from its publisher.",
  },
  source_incomplete: {
    ar: "لم يُرجع المصدر النص الكامل للمادة.",
    en: "The publisher did not return the complete text.",
  },
  unsupported_translation: {
    ar: "الترجمة المطلوبة غير متاحة لهذه المادة.",
    en: "The requested translation is unavailable for this item.",
  },
  display_rights_unverified: {
    ar: "عرض النص الكامل ينتظر التحقق من إذن المصدر.",
    en: "Permission to display the full text has not been verified.",
  },
};
export function sourceOutcomeLabel(code: SourceFailureCode, ar: boolean) {
  return labels[code][ar ? "ar" : "en"];
}
export function safeSourceFailure(code: unknown): SourceFailureCode {
  const parsed = reason.safeParse(code);
  return parsed.success ? parsed.data : "source_unavailable";
}
