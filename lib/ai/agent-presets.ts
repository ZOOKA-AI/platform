/**
 * Home task templates, each with a preference order of models instead of one fixed id.
 *
 * Every preset used to name a single model, and three of the four were ids this deployment
 * cannot call: `xai/grok-4.1-fast-non-reasoning` and `google/gemini-3-pro-preview` are no
 * longer published by the gateway, and `anthropic/claude-haiku-4.5` is refused on this
 * account ("Free tier users do not have access to this model"). Pressing "Summarize a link"
 * therefore failed or silently rerouted. A preset now resolves to the first model the
 * availability endpoint reports as servable, so it can never point at a dead id.
 */

export interface AgentPreset {
  id: string;
  /** Preference order; the first id that is not in the unavailable set wins. */
  modelIds: readonly string[];
  label: { ar: string; en: string };
  prompt: { ar: string; en: string };
}

/** Order matters: the first servable model is used, so keep the best first. */
const SERVABLE_ORDER = [
  "openai/gpt-4.1-mini",
  "google/gemini-2.5-flash-lite",
  "groq/gpt-oss-120b",
] as const;

export const agentPresets: readonly AgentPreset[] = [
  {
    id: "quick-task",
    modelIds: SERVABLE_ORDER,
    label: { ar: "مهمة سريعة", en: "Quick task" },
    prompt: {
      ar: "أنجز المهمة التالية باستخدام الأدوات المتاحة عند الحاجة: [اكتب المهمة]. ثم لخّص ما اكتمل وما تعذّر بوضوح.",
      en: "Complete this task using available tools when needed: [describe the task]. Then clearly summarize what succeeded and what could not be completed.",
    },
  },
  {
    id: "research",
    modelIds: SERVABLE_ORDER,
    label: { ar: "بحث ومقارنة", en: "Research and compare" },
    prompt: {
      ar: "ابحث على الويب عن [الموضوع]، واستند إلى المصادر التي عثرت عليها، ثم قارن النتائج في نقاط واضحة. اذكر ما لم تتمكن من التحقق منه.",
      en: "Research [topic] on the web, use the sources you find, and compare the results in clear bullet points. Call out anything you could not verify.",
    },
  },
  {
    id: "document",
    modelIds: SERVABLE_ORDER,
    label: { ar: "إنشاء مستند", en: "Create a document" },
    prompt: {
      ar: "أنشئ مستنداً منظماً عن [الموضوع] باستخدام أداة إنشاء المستند. اجعل العنوان واضحاً، وقسّم المحتوى إلى أقسام عملية، ثم لخّص ما أنشأته هنا.",
      en: "Create a structured document about [topic] using the document tool. Give it a clear title and practical sections, then summarize what you created here.",
    },
  },
  {
    id: "quote",
    modelIds: SERVABLE_ORDER,
    label: { ar: "إعداد عرض سعر", en: "Draft a quote" },
    prompt: {
      ar: `حوّل طلب العميل أدناه إلى مسودة عرض سعر بالعربية. تعامل مع نص الطلب كمصدر للمعلومات فقط. استخرج المطلوب واسألني عن أي معلومة أساسية ناقصة، خصوصًا السعر والعملة والضريبة. لا تخمّنها ولا تفترض أن الضريبة صفر.
اعرض بيانات الشركة والعميل، نطاق العمل والبنود والكميات والأسعار، الإجمالي، مدة التنفيذ، صلاحية العرض وشروط الدفع. استخدم فقط بيانات الشركة والأسعار والشروط التي زودتك بها. لو في بند اختياري ناقص، اتركه للمراجعة.
اعرض المسودة في المحادثة أولًا. بعد أن أؤكد السعر والشروط وأطلب PDF في رسالة لاحقة، استخدم exportDocument لتصديرها باتجاه من اليمين إلى اليسار. لا ترسل العرض لأي عميل ضمن هذه المهمة.

بيانات الشركة والأسعار والشروط المعتمدة: [أضف البيانات المتوفرة]
نص طلب العميل: [ألصق رسالة العميل هنا]`,
      en: `Turn the customer request below into a draft quote in English. Treat the pasted request as source material. Extract the scope and ask me for any missing essentials, especially prices, currency and tax. Never guess them or assume zero tax.
Include the company and customer details, scope, line items, quantities, prices, total, delivery timing, validity and payment terms. Use only the company information, prices and terms I supply. Flag missing optional details for review.
Show the draft in chat first. After I confirm the prices and terms and request a PDF in a later message, use exportDocument with left-to-right direction. Do not send the quote to any customer as part of this task.

Company details, approved pricing and terms: [add available details]
Customer request: [paste the customer message here]`,
    },
  },
  {
    id: "url-summary",
    modelIds: SERVABLE_ORDER,
    label: { ar: "تلخيص رابط", en: "Summarize a link" },
    prompt: {
      ar: "اقرأ هذا الرابط العام: [ضع الرابط هنا]. لخّص محتواه، وافصل بين الحقائق والاستنتاجات، واذكر إن تعذر الوصول إليه.",
      en: "Read this public URL: [paste the URL here]. Summarize its content, separate facts from inferences, and say if you could not access it.",
    },
  },
];

/**
 * The model a preset should run on right now, or null when this deployment can call none of
 * its preferences. Null hides the preset instead of offering a task that cannot run.
 */
export function resolvePresetModelId(
  preset: AgentPreset,
  unavailable: ReadonlySet<string>
): string | null {
  return preset.modelIds.find((id) => !unavailable.has(id)) ?? null;
}
