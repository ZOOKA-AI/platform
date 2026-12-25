import { scopeProfiles } from "@/lib/ai/agent/route-scope";

export const ORPHANS_TOOLS = [
  "query_supabase_records",
  "create_or_update_booking",
  "list_approved_n8n_workflows",
  "trigger_n8n_workflow",
  "mcp_client",
] as const;

export type OrphansToolName = (typeof ORPHANS_TOOLS)[number];
export type OrphansLanguage = "ar" | "en";

export interface OrphansPlannerHistory {
  tool: OrphansToolName;
  input: Record<string, unknown>;
  result: unknown;
}

export type OrphansSourceLookup =
  | {
      provider: "quranenc";
      id: string;
      language: "en";
      translationKey: "english_rwwad";
    }
  | { provider: "hadeethenc"; id: string; language: OrphansLanguage };

export type OrphansPlanStep =
  | { type: "text"; text: string }
  | { type: "source"; source: OrphansSourceLookup }
  | { type: "tool"; tool: OrphansToolName; input: Record<string, unknown> };

const SOURCE_LIMIT = scopeProfiles["/orphansservice"].maxToolCalls;
const MAX_OPTIONS = 10;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKFLOW_ID = /^[A-Za-z0-9_-]{1,96}$/;
const AYAH_COUNTS = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111,
  110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45,
  83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55,
  78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20,
  56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21,
  11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];
const SURAHS: Record<string, number> = {
  الفاتحة: 1,
  البقرة: 2,
  الكهف: 18,
  مريم: 19,
  يس: 36,
  الرحمن: 55,
  الملك: 67,
  الإخلاص: 112,
  الفلق: 113,
  الناس: 114,
};
const copy = (lang: OrphansLanguage, ar: string, en: string) =>
  lang === "ar" ? ar : en;
export function orphansLanguage(text: string): OrphansLanguage {
  return /\p{Script=Arabic}/u.test(text) ? "ar" : "en";
}

function digits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/gu, (character) =>
    String(character.charCodeAt(0) & 15)
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function successList(result: unknown, key: "records" | "workflows"): unknown[] {
  const value = record(result);
  return value?.ok === true && Array.isArray(value[key]) ? value[key] : [];
}

function str(value: unknown, limit = 160): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= limit
    ? value
    : undefined;
}

function uuid(value: unknown): string | undefined {
  return typeof value === "string" && UUID.test(value) ? value : undefined;
}

interface SlotChoice {
  serviceId: string;
  serviceName: string;
  slotId: string;
  startsAt: string;
  endsAt: string;
}

function serviceSlots(result: unknown) {
  const choices: SlotChoice[] = [];
  for (const item of successList(result, "records")) {
    const service = record(item);
    const serviceId = uuid(service?.id);
    const serviceName = str(service?.name);
    if (
      !service ||
      !serviceId ||
      !serviceName ||
      service.status !== "active" ||
      !Array.isArray(service.availableSlots)
    ) {
      continue;
    }
    for (const item of service.availableSlots) {
      const slot = record(item);
      const slotId = uuid(slot?.id);
      const startsAt = str(slot?.startsAt, 40);
      const endsAt = str(slot?.endsAt, 40);
      if (
        slotId &&
        startsAt &&
        endsAt &&
        Number.isFinite(Date.parse(startsAt)) &&
        Date.parse(endsAt) > Date.parse(startsAt)
      ) {
        choices.push({ serviceId, serviceName, slotId, startsAt, endsAt });
      }
      if (choices.length === MAX_OPTIONS) {
        return choices;
      }
    }
  }
  return choices;
}

function enrolledWorkflows(result: unknown) {
  return successList(result, "workflows")
    .slice(0, MAX_OPTIONS)
    .flatMap((item) => {
      const row = record(item);
      const workflowId = str(row?.workflowId, 96);
      const workflowVersion = str(row?.workflowVersion, 96);
      if (
        !workflowId ||
        !workflowVersion ||
        !WORKFLOW_ID.test(workflowId) ||
        !WORKFLOW_ID.test(workflowVersion)
      ) {
        return [];
      }
      return [
        {
          workflowId,
          workflowVersion,
          channel: str(row?.channel, 20),
          recipient: str(row?.recipient, 254),
        },
      ];
    });
}

function quranReference(value: string): OrphansPlanStep | undefined {
  const aliases = Object.keys(SURAHS).join("|");
  const numeric = value.match(
    /(?:(?:\b(?:qur[’'‘]?an|surah|quranenc)\s*|(?:القرآن|قرآن|سورة)\s*(?:رقم\s*)?)|^)(\d{1,3})\s*[:：/]\s*(\d{1,3})(?!\d)/iu
  );
  const named = value.match(
    new RegExp(
      `(?<![\\p{L}\\p{N}\\p{M}])(?:سورة\\s+)?(${aliases})(?![\\p{L}\\p{N}\\p{M}])(?:\\s*(?::|من\\s+آية|الآية|آية)\\s*(\\d{1,3})(?!\\d))?`,
      "u"
    )
  );
  const verse = value.match(/(?:آية|الآية)\s*(\d{1,3})\s+من\s+سورة/u);
  const surah = numeric
    ? Number(numeric[1])
    : named
      ? SURAHS[named[1]]
      : /آية الكرسي/u.test(value)
        ? 2
        : 0;
  const ayahText = numeric?.[2] ?? named?.[2] ?? verse?.[1];
  const ayah = ayahText
    ? Number(ayahText)
    : /آية الكرسي/u.test(value)
      ? 255
      : undefined;
  if (
    !AYAH_COUNTS[surah - 1] ||
    ayah === undefined ||
    ayah < 1 ||
    ayah > AYAH_COUNTS[surah - 1]
  ) {
    return;
  }
  return {
    type: "source",
    source: {
      provider: "quranenc",
      id: `${surah}:${ayah}`,
      language: "en",
      translationKey: "english_rwwad",
    },
  };
}

function hadithReference(
  value: string,
  lang: OrphansLanguage
): OrphansPlanStep | undefined {
  // Publisher item IDs and numbers from a hadith collection are different identifiers.
  const citation = value.match(
    /\bhadeethenc\s*(?:(?:id|رقم)\s*)?[:#]?\s*([1-9]\d{0,9})(?!\d)/iu
  );
  return citation
    ? {
        type: "source",
        source: { provider: "hadeethenc", id: citation[1], language: lang },
      }
    : undefined;
}

type DeliveryChannel = "notification" | "email" | "whatsapp";

function deliveryHelp(channel: DeliveryChannel, lang: OrphansLanguage) {
  switch (channel) {
    case "email":
      return copy(
        lang,
        "اختر رقم بريد معتمدًا وأدخل الموضوع والنص. أرسل بريد 2 الموضوع: موعد، النص: تم تأكيد الموعد.",
        "Choose an approved email workflow number and include the subject and message. Send email 2 subject: Appointment message: Your appointment is confirmed."
      );
    case "whatsapp":
      return copy(
        lang,
        "اختر رقم سير عمل واتساب التجريبي وأدخل نص الرسالة. مثال: أرسل واتساب 3: تم تأكيد الموعد.",
        "Choose your enrolled WhatsApp test workflow and include the message. Example: Send WhatsApp 3: Your appointment is confirmed."
      );
    default:
      return copy(
        lang,
        "اختر رقم سير عمل الإشعارات المعتمد وأدخل نصًا موجّهًا. مثال: أرسل إشعار 1: تم تأكيد الموعد.",
        "Choose an approved notification workflow and include a targeted message. Example: Send notification 1: Your appointment is confirmed."
      );
  }
}

function deliveryCommand(text: string) {
  const match = digits(text).match(
    /^(?:إرسال|ارسال|أرسل|ارسل|ابعت|أبعث|ابعث|send)\s+(?:(?:a|an)\s+)?(إشعار|اشعار|notification|البريد(?:\s+الإلكتروني)?|بريد(?:\s+إلكتروني)?|إيميل|ايميل|e-?mail|واتساب|واتس\s*(?:آب|اب)|whatsapp)(?=\s|[:：#]|$)\s*(?:(?:رقم\s*|#\s*)?([1-9]\d?)(?=\s|[:：]|$))?\s*/iu
  );
  if (!match) {
    return;
  }
  const channelWord = match[1].toLowerCase();
  const channel: DeliveryChannel = /whatsapp|واتس/iu.test(channelWord)
    ? "whatsapp"
    : /e-?mail|بريد|[إا]يميل/iu.test(channelWord)
      ? "email"
      : "notification";
  const rest = text.slice(match[0].length).trim();
  const index = match[2] ? Number(match[2]) - 1 : undefined;
  const email =
    channel === "email"
      ? rest
          .replace(/^[:：]\s*/u, "")
          .match(
            /^(?:subject|الموضوع|موضوع)\s*[:：]\s*(.{1,160}?)\s*(?:[;؛،]\s*|\s+)(?:message|body|النص|الرسالة|نص)\s*[:：]\s*([\s\S]+)$/iu
          )
      : null;
  const subject = email?.[1].trim();
  const message =
    channel === "email"
      ? email?.[2].trim()
      : rest.match(/^[:：]\s*([\s\S]+)$/u)?.[1].trim();
  if (
    !message ||
    message.length > 2048 ||
    (channel === "email" && !subject) ||
    (channel === "notification" && /@(?:all|channel|here)\b/iu.test(message))
  ) {
    return { channel, index };
  }
  return { channel, index, message, subject };
}

/** A bounded local planner. Only the server's scoped runtime may execute returned tools. */
export function planOrphansMessage(
  text: string,
  history: readonly OrphansPlannerHistory[] = [],
  options: { enabledTools?: readonly OrphansToolName[] } = {}
): OrphansPlanStep[] {
  const lang = orphansLanguage(text);
  const reply = (ar: string, en: string): OrphansPlanStep => ({
    type: "text",
    text: copy(lang, ar, en),
  });
  const tool = (
    name: OrphansToolName,
    input: Record<string, unknown> = {}
  ): OrphansPlanStep =>
    !options.enabledTools || options.enabledTools.includes(name)
      ? { type: "tool", tool: name, input }
      : reply(
          "هذه الأداة غير متاحة في حسابك.",
          "This tool is unavailable for your account."
        );
  if (text.length > 6000) {
    return [reply("أرسل طلبًا أقصر.", "Send a shorter request.")];
  }
  const original = text.trim();
  const value = digits(original);
  const recent = history.slice(-32);
  const workflowResult = recent.findLast(
    (entry) => entry.tool === "list_approved_n8n_workflows"
  )?.result;
  const delivery = deliveryCommand(original);
  if (delivery) {
    const clarification: OrphansPlanStep = {
      type: "text",
      text: deliveryHelp(delivery.channel, lang),
    };
    if (!delivery.message) {
      return [clarification];
    }
    if (!workflowResult) {
      return [tool("list_approved_n8n_workflows"), clarification];
    }
    const enrolled = enrolledWorkflows(workflowResult);
    const matching = enrolled.filter(
      (entry) => entry.channel === delivery.channel
    );
    const choice =
      delivery.index === undefined
        ? matching.length === 1
          ? matching[0]
          : undefined
        : enrolled[delivery.index];
    if (choice?.channel !== delivery.channel || !choice.recipient) {
      return [clarification];
    }
    return [
      tool("trigger_n8n_workflow", {
        workflowId: choice.workflowId,
        workflowVersion: choice.workflowVersion,
        payload: {
          channel: delivery.channel,
          recipient: choice.recipient,
          message: delivery.message,
          ...(delivery.subject ? { subject: delivery.subject } : {}),
        },
      }),
    ];
  }
  const quran = quranReference(value);
  if (quran) {
    return [quran];
  }
  if (/(?:qur[’'‘]?an|quran|surah|القرآن|قرآن|سورة|آية الكرسي)/iu.test(value)) {
    return [
      reply(
        "اكتب رقم السورة والآية، مثل: قرآن 2:255.",
        "Enter the surah and verse, such as Quran 2:255."
      ),
    ];
  }
  if (
    /(?:\bhadith\b|\bhadeethenc\b|(?<![\p{L}\p{N}\p{M}])(?:[وفبك]?(?:ال)?|لل)(?:حديث|بخاري|صحيح مسلم)(?![\p{L}\p{N}\p{M}])|\bbukhari\b|\bmuslim\b)/iu.test(
      value
    )
  ) {
    return [
      hadithReference(value, lang) ??
        reply(
          "اكتب رقم المادة كما يظهر في موسوعة الأحاديث، مثل HadeethEnc 2962.",
          "Enter the publisher’s item ID, such as HadeethEnc 2962."
        ),
    ];
  }

  const reschedule = value.match(
    /^(?:(?:غيّر|غير|عدل|عدّل)\s+الحجز\s*#?([1-9]\d?)\s+(?:إلى|الى)\s+الموعد\s*#?([1-9]\d?)|reschedule booking\s*#?([1-9]\d?)\s+to slot\s*#?([1-9]\d?))$/iu
  );
  if (reschedule) {
    const bookingHistory = recent.findLast(
      (entry) =>
        entry.tool === "query_supabase_records" &&
        entry.input.table === "bookings"
    );
    const serviceHistory = recent.findLast(
      (entry) =>
        entry.tool === "query_supabase_records" &&
        entry.input.table === "services"
    );
    const missing: OrphansPlanStep[] = [];
    if (!bookingHistory) {
      missing.push(tool("query_supabase_records", { table: "bookings" }));
    }
    if (!serviceHistory) {
      missing.push(tool("query_supabase_records", { table: "services" }));
    }
    if (missing.length) {
      return missing;
    }
    const bookingIndex = Number(reschedule[1] ?? reschedule[3]) - 1;
    const slotIndex = Number(reschedule[2] ?? reschedule[4]) - 1;
    const booking = record(
      successList(bookingHistory?.result, "records")[bookingIndex]
    );
    const selected = serviceSlots(serviceHistory?.result)[slotIndex];
    const bookingId = uuid(booking?.id);
    const previousSlotId = uuid(booking?.slotId);
    return [
      selected && bookingId && previousSlotId
        ? tool("create_or_update_booking", {
            operation: "update",
            bookingId,
            previousSlotId,
            ...selected,
          })
        : reply(
            "اختر رقم حجز ورقم موعد من القوائم.",
            "Choose a booking number and an available slot number from the lists."
          ),
    ];
  }

  const readOptions = history
    .slice(-12)
    .filter(
      (entry) =>
        entry.tool === "list_approved_n8n_workflows" ||
        (entry.tool === "query_supabase_records" &&
          entry.input.table === "services")
    );
  const latestOptions = readOptions.at(-1);
  const selectedSlot = value.match(
    /^(?:(?:احجز|اختار|أختار|اختر|حجز)\s*(?:(?:الموعد|الخيار)\s*)?|(?:(?:book|choose|select)\s*(?:(?:slot|option)\s*)?))?#?\s*([1-9]\d?)\s*[.!؟]?$/iu
  );
  if (selectedSlot && latestOptions?.tool === "query_supabase_records") {
    const selected = serviceSlots(latestOptions.result)[
      Number(selectedSlot[1]) - 1
    ];
    return [
      selected
        ? tool("create_or_update_booking", { operation: "create", ...selected })
        : reply(
            "اختر رقم موعد ظاهر في القائمة.",
            "Choose an available slot number from the list."
          ),
    ];
  }

  const workflow = value.match(
    /^(?:شغّل|شغل|تشغيل|run)\s+(?:n8n\s+|(?:سير عمل|workflow)\s+)#?([1-9]\d?)$/iu
  );
  if (workflow) {
    const option = enrolledWorkflows(workflowResult)[Number(workflow[1]) - 1];
    if (!option) {
      return [tool("list_approved_n8n_workflows")];
    }
    if (
      option.channel === "email" ||
      option.channel === "notification" ||
      option.channel === "whatsapp"
    ) {
      return [{ type: "text", text: deliveryHelp(option.channel, lang) }];
    }
    return [
      tool("trigger_n8n_workflow", {
        workflowId: option.workflowId,
        workflowVersion: option.workflowVersion,
      }),
    ];
  }

  const steps: OrphansPlanStep[] = [];
  if (/\bn8n\b|سير العمل|سير عمل|الأتمتة|\bworkflows?\b/iu.test(value)) {
    steps.push(tool("list_approved_n8n_workflows"));
  }
  if (
    /خدمات|الخدمة|المواعيد المتاحة|احجز|\b(?:services?|available slots?|book an appointment)\b/iu.test(
      value
    )
  ) {
    steps.push(tool("query_supabase_records", { table: "services" }));
  }
  if (
    /حجوزات|حجزي|مواعيدي|\b(?:bookings|my appointments?|reservations)\b/iu.test(
      value
    )
  ) {
    steps.push(tool("query_supabase_records", { table: "bookings" }));
  }
  if (/طلبات|طلبي|\b(?:orders?|my purchases)\b/iu.test(value)) {
    steps.push(tool("query_supabase_records", { table: "orders" }));
  }
  if (/فواتير|فاتورة|\binvoices?\b/iu.test(value)) {
    steps.push(tool("query_supabase_records", { table: "invoices" }));
  }
  if (/\bmcp\b|دليل الموصلات|\bconnector (?:list|directory)\b/iu.test(value)) {
    steps.push(tool("mcp_client", { action: "discover" }));
  }
  return steps.length
    ? steps.slice(0, SOURCE_LIMIT)
    : [
        reply(
          "حدد ما تريد عرضه: الخدمات والمواعيد المتاحة، الحجوزات، الطلبات، الفواتير، سير عمل n8n، أو مرجع آية أو حديث.",
          "Choose services and open slots, bookings, orders, invoices, n8n workflows, or a Qur’an or hadith reference."
        ),
      ];
}

export interface OrphansResultCard {
  title: string;
  items: { label: string; value: string }[];
}

export function formatOrphansToolResult(
  tool: OrphansToolName,
  input: Record<string, unknown>,
  result: unknown,
  lang: OrphansLanguage
): OrphansResultCard {
  const response = record(result);
  const card = (
    ar: string,
    en: string,
    items: OrphansResultCard["items"] = []
  ): OrphansResultCard => ({ title: copy(lang, ar, en), items });
  if (response?.ok !== true) {
    return card("تعذّر إكمال هذه الخطوة.", "This step could not be completed.");
  }
  if (tool === "query_supabase_records" && input.table === "services") {
    const slots = serviceSlots(result);
    if (!slots.length) {
      return card(
        "لا توجد مواعيد متاحة حاليًا.",
        "There are no available slots."
      );
    }
    return card(
      "اختر رقم الموعد لطلب الحجز.",
      "Choose a slot number to request a booking.",
      slots.map((slot, index) => ({
        label: `${index + 1}. ${slot.serviceName}`,
        value: slot.startsAt,
      }))
    );
  }
  if (tool === "list_approved_n8n_workflows") {
    const workflows = enrolledWorkflows(result);
    return workflows.length
      ? card(
          "سير العمل المسجّلة في حسابك",
          "Workflows enrolled for your account",
          workflows.map((flow, index) => ({
            label: `${index + 1}. ${flow.workflowId}`,
            value: flow.channel ?? flow.workflowVersion,
          }))
        )
      : card(
          "لا توجد مهام n8n مسجّلة في حسابك.",
          "No n8n workflows are enrolled for your account."
        );
  }
  if (tool === "trigger_n8n_workflow") {
    return response.status === "accepted"
      ? card(
          "قبل n8n طلب التشغيل. حالة تسليم الرسالة غير مؤكدة.",
          "n8n accepted the execution request. Message delivery is unconfirmed."
        )
      : card(
          "حالة تشغيل سير العمل غير مؤكدة.",
          "Workflow execution is unconfirmed."
        );
  }
  if (tool === "create_or_update_booking") {
    const booking = record(response.booking);
    const id = uuid(booking?.id);
    return id && booking?.status === "confirmed"
      ? card("الحجز مؤكد.", "Booking confirmed.", [
          { label: copy(lang, "المرجع", "Reference"), value: id },
        ])
      : card("حالة الحجز غير مؤكدة.", "Booking status is unconfirmed.");
  }
  const records = successList(result, "records");
  if (!records.length) {
    return card("لا توجد سجلات مطابقة.", "No matching records.");
  }
  const rows = records.flatMap((item, index) => {
    const row = record(item);
    const title = str(row?.reference) ?? str(row?.serviceName) ?? uuid(row?.id);
    const amount =
      typeof row?.amountMinor === "number" &&
      Number.isSafeInteger(row.amountMinor) &&
      str(row.currency, 3)
        ? `${row.amountMinor} ${row.currency} (${copy(lang, "وحدة صغرى", "minor units")})`
        : undefined;
    return title
      ? [
          {
            label: `${index + 1}. ${title}`,
            value: [str(row?.status, 40), str(row?.startsAt, 40), amount]
              .filter(Boolean)
              .join(" · "),
          },
        ]
      : [];
  });
  return rows.length
    ? card("سجلات الحساب", "Account records", rows)
    : card("لا توجد تفاصيل متاحة للعرض.", "No record details are available.");
}
