import "server-only";
import { captureException } from "@sentry/nextjs";
import { generateText } from "ai";
import { sql } from "drizzle-orm";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { getLanguageModel } from "@/lib/ai/providers";
import { adminDb } from "@/lib/db/queries";
import { claimWebhookEvent } from "@/lib/webhooks/events";

/**
 * WhatsApp support centre for ZOOKA-AI.
 *
 * Meta's webhook stays on n8n (the verified receiver). n8n posts each inbound
 * text here, this module decides the answer and whether it may be sent, and n8n
 * performs the single send. Keeping the decision here means the free-service
 * message ceiling, the escalation rules and the conversation record all live in
 * the product instead of inside a workflow.
 */

/** First 1,000 service messages per month are free on the WhatsApp Business Platform. */
const DEFAULT_FREE_MONTHLY_CAP = 1000;

export interface SupportDecision {
  send: boolean;
  reply: string;
  needsHuman: boolean;
  ticket: string | null;
  reason: string;
  model: string | null;
  duplicate?: boolean;
  /** Row id of the outbound message, so its delivery status can be tracked. */
  outboundId: string | null;
}

const HOLDING_AR = "وصلتنا رسالتك، وسيتواصل معك أحد أفراد فريق ZOOKA-AI قريبًا.";
const HOLDING_EN =
  "We received your message and a member of the ZOOKA-AI team will reply shortly.";

const SUPPORT_SYSTEM = `أنت موظف دعم عملاء في ZOOKA-AI (zooka-ai.com)، منصة وكلاء ذكاء اصطناعي.
قواعد ملزمة:
- أجب بلغة العميل: عربي إذا كتب بالعربية، وإنجليزي إذا كتب بالإنجليزية. ردود قصيرة وواضحة، بحد أقصى ٩٠٠ حرف.
- استخدم الحقائق التالية فقط: الخطة المجانية 0$ وفيها 1,000 رسالة شهريًا بدون وضع الوكيل؛ Pro بـ19$ شهريًا (10,000 رسالة و500 تشغيل وكيل)؛ Business بـ49$ شهريًا (100,000 رسالة و5,000 تشغيل وكيل ومساحات فريق). التسجيل من zooka-ai.com/register، تفاصيل الخطط في zooka-ai.com/pricing، والمساعدة في zooka-ai.com/docs.
- التكاملات المدعومة: Gmail، Google Drive، Google Calendar، GitHub، Vercel، n8n، Stripe، LinkedIn.
- لا تطلب أبدًا كلمة مرور أو رمز تحقق (OTP) أو رقم بطاقة أو أي بيانات دفع. لا تعد بميزة غير مذكورة أعلاه. لا ترسل عروضًا تسويقية.
- إن لم تعرف الجواب أو كان الطلب عن فاتورة أو استرجاع أو مشكلة دخول أو شكوى، قل إنك ستحوّل المحادثة إلى فريق بشري ولا تخمّن.
- لا تذكر أنك نموذج لغوي، وكن مهنيًا ومختصرًا.`;

const ESCALATION_PATTERNS: { intent: string; pattern: RegExp }[] = [
  {
    intent: "billing",
    pattern:
      /refund|استرجاع|استرداد|chargeback|invoice|فاتورة|فواتير|billing|اشتراك مدفوع/i,
  },
  { intent: "complaint", pattern: /complain|شكوى|أشتكي|اشتكي|سيء|زعلان/i },
  {
    intent: "account_access",
    pattern:
      /password|كلمة السر|كلمة المرور|كلمه السر|otp|رمز التحقق|لا أستطيع الدخول|ما اقدر ادخل|مسروق|اختراق/i,
  },
  {
    intent: "cancellation",
    pattern: /cancel|إلغاء|الغاء الاشتراك|حذف الحساب|delete my account/i,
  },
  { intent: "outage", pattern: /bug|عطل|لا يعمل|خطأ في|error 500|توقف/i },
];

function freeMonthlyCap(): number {
  const raw = Number(process.env.SUPPORT_FREE_MONTHLY_CAP ?? "");
  return Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : DEFAULT_FREE_MONTHLY_CAP;
}

function isArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

function detectIntent(text: string): string | null {
  for (const { intent, pattern } of ESCALATION_PATTERNS) {
    if (pattern.test(text)) {
      return intent;
    }
  }
  return null;
}

function ticketRef(): string {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const salt = Math.random().toString(36).toUpperCase().slice(2, 5);
  return `ZK-${stamp}${salt}`;
}

interface ConversationRow {
  id: string;
  ticketRef: string;
  needsHuman: boolean;
  language: string | null;
}

interface HistoryRow {
  direction: string;
  body: string | null;
}

/**
 * Decides the reply for one inbound WhatsApp text. Never sends anything: the
 * caller sends only when `send` is true, which keeps every outbound message
 * inside the free ceiling and out of unapproved marketing.
 */
export async function handleSupportMessage(input: {
  waId: string;
  text: string;
  messageId?: string | null;
  profileName?: string | null;
}): Promise<SupportDecision> {
  const waId = (input.waId ?? "").trim();
  const text = (input.text ?? "").trim();
  const language = isArabic(text) ? "ar" : "en";

  if (!/^[1-9]\d{7,14}$/.test(waId)) {
    return {
      send: false,
      reply: "",
      needsHuman: false,
      ticket: null,
      outboundId: null,
      reason: "invalid_recipient",
      model: null,
    };
  }
  if (!text) {
    return {
      send: false,
      reply: "",
      needsHuman: false,
      ticket: null,
      outboundId: null,
      reason: "empty_text",
      model: null,
    };
  }

  if (input.messageId) {
    const firstDelivery = await claimWebhookEvent({
      provider: "whatsapp-support",
      externalId: input.messageId,
      payload: { waId },
      failClosed: true,
    });
    if (!firstDelivery) {
      return {
        send: false,
        reply: "",
        needsHuman: false,
        ticket: null,
        outboundId: null,
        reason: "duplicate",
        model: null,
        duplicate: true,
      };
    }
  }

  const q = adminDb();
  const ref = ticketRef();
  const [conversation] = (await q.execute(sql`
    INSERT INTO "SupportConversation"
      ("waId", "profileName", "ticketRef", "language", "messageCount", "lastInboundAt", "updatedAt")
    VALUES (${waId}, ${input.profileName ?? null}, ${ref}, ${language}, 1, now(), now())
    ON CONFLICT ("waId") DO UPDATE SET
      "messageCount" = "SupportConversation"."messageCount" + 1,
      "profileName" = COALESCE(EXCLUDED."profileName", "SupportConversation"."profileName"),
      "language" = EXCLUDED."language",
      "lastInboundAt" = now(),
      "updatedAt" = now()
    RETURNING id, "ticketRef", "needsHuman", language
  `)) as unknown as ConversationRow[];

  const intent = detectIntent(text);

  await q.execute(sql`
    INSERT INTO "SupportMessage" ("conversationId", "waId", direction, "messageId", body, intent)
    VALUES (${conversation.id}, ${waId}, 'inbound', ${input.messageId ?? null}, ${text}, ${intent})
  `);

  const [usage] = (await q.execute(sql`
    SELECT count(*)::int AS outbound
    FROM "SupportMessage"
    WHERE direction = 'outbound' AND "createdAt" >= date_trunc('month', now())
  `)) as unknown as { outbound: number }[];
  const cap = freeMonthlyCap();
  const capReached = (usage?.outbound ?? 0) >= cap;

  const history = (await q.execute(sql`
    SELECT direction, body
    FROM "SupportMessage"
    WHERE "conversationId" = ${conversation.id}
    ORDER BY "createdAt" DESC
    LIMIT 8
  `)) as unknown as HistoryRow[];

  const transcript = history
    .reverse()
    .map(
      (row) =>
        `${row.direction === "inbound" ? "العميل" : "ZOOKA-AI"}: ${row.body ?? ""}`
    )
    .join("\n");

  let reply = "";
  let model: string | null = null;
  let reason = "ok";
  let needsHuman = Boolean(intent);

  if (capReached) {
    reason = "free_cap_reached";
    needsHuman = true;
    reply = language === "ar" ? HOLDING_AR : HOLDING_EN;
  } else {
    try {
      const generated = await generateText({
        model: getLanguageModel(DEFAULT_CHAT_MODEL),
        system: SUPPORT_SYSTEM,
        prompt: `${transcript}\n\nاكتب رد ZOOKA-AI التالي فقط، بدون أي بادئة.`,
        abortSignal: AbortSignal.timeout(30_000),
      });
      reply = generated.text.trim();
      model = DEFAULT_CHAT_MODEL;
      if (!reply) {
        throw new Error("empty support reply");
      }
    } catch {
      reason = "ai_failed";
      needsHuman = true;
      reply = language === "ar" ? HOLDING_AR : HOLDING_EN;
    }
  }

  const send = !capReached && reason === "ok";
  const sendStatus = send
    ? "queued"
    : capReached
      ? "blocked_free_cap"
      : "held_for_human";

  const inserted = (await q.execute(sql`
    INSERT INTO "SupportMessage"
      ("conversationId", "waId", direction, body, intent, model, "sendStatus")
    VALUES (${conversation.id}, ${waId}, 'outbound', ${reply}, ${intent}, ${model}, ${sendStatus})
    RETURNING id
  `)) as unknown as { id: string }[];
  const outboundId = inserted?.[0]?.id ?? null;

  await q.execute(sql`
    UPDATE "SupportConversation"
    SET "needsHuman" = ${needsHuman},
        status = ${needsHuman ? "needs_human" : "open"},
        "lastOutboundAt" = ${send ? sql`now()` : sql`"lastOutboundAt"`},
        "updatedAt" = now()
    WHERE id = ${conversation.id}
  `);

  return {
    send,
    reply,
    needsHuman,
    ticket: conversation.ticketRef,
    reason,
    model,
    outboundId,
  };
}

export interface SupportSummary {
  conversations: number;
  needsHuman: number;
  newToday: number;
  inboundThisMonth: number;
  outboundThisMonth: number;
  freeCap: number;
  queue: {
    ticket: string;
    waId: string;
    name: string | null;
    status: string;
    lastInboundAt: string | null;
    lastMessage: string | null;
  }[];
}

/** Read-only view for the admin report and for the support screen. */
export async function getSupportSummary(): Promise<SupportSummary> {
  const q = adminDb();
  const [counts] = (await q.execute(sql`
    SELECT
      (SELECT count(*)::int FROM "SupportConversation") AS conversations,
      (SELECT count(*)::int FROM "SupportConversation" WHERE "needsHuman") AS "needsHuman",
      (SELECT count(*)::int FROM "SupportConversation" WHERE "createdAt" >= now() - interval '24 hours') AS "newToday",
      (SELECT count(*)::int FROM "SupportMessage" WHERE direction = 'inbound' AND "createdAt" >= date_trunc('month', now())) AS "inboundThisMonth",
      (SELECT count(*)::int FROM "SupportMessage" WHERE direction = 'outbound' AND "createdAt" >= date_trunc('month', now())) AS "outboundThisMonth"
  `)) as unknown as Omit<SupportSummary, "freeCap" | "queue">[];

  const queue = (await q.execute(sql`
    SELECT c."ticketRef" AS ticket,
           c."waId" AS "waId",
           c."profileName" AS name,
           c.status,
           c."lastInboundAt" AS "lastInboundAt",
           (
             SELECT m.body FROM "SupportMessage" m
             WHERE m."conversationId" = c.id AND m.direction = 'inbound'
             ORDER BY m."createdAt" DESC LIMIT 1
           ) AS "lastMessage"
    FROM "SupportConversation" c
    WHERE c."needsHuman"
    ORDER BY c."lastInboundAt" DESC NULLS LAST
    LIMIT 10
  `)) as unknown as SupportSummary["queue"];

  return {
    conversations: counts?.conversations ?? 0,
    needsHuman: counts?.needsHuman ?? 0,
    newToday: counts?.newToday ?? 0,
    inboundThisMonth: counts?.inboundThisMonth ?? 0,
    outboundThisMonth: counts?.outboundThisMonth ?? 0,
    freeCap: freeMonthlyCap(),
    queue,
  };
}

/**
 * Records whether the reply that was queued for this message actually reached
 * Meta. The send itself is performed by the caller (the secure gateway), which
 * keeps this module free of outbound side effects.
 */
export async function recordSupportSendResult(input: {
  waId: string;
  messageId?: string | null;
  ok: boolean;
  detail?: string | null;
}): Promise<void> {
  const waId = (input.waId ?? "").trim();
  if (!/^[1-9]\d{7,14}$/.test(waId)) {
    return;
  }
  const q = adminDb();
  await q.execute(sql`
    UPDATE "SupportMessage"
    SET "sendStatus" = ${input.ok ? "sent" : "failed"}
    WHERE id = (
      SELECT m.id FROM "SupportMessage" m
      JOIN "SupportConversation" c ON c.id = m."conversationId"
      WHERE c."waId" = ${waId} AND m.direction = 'outbound'
      ORDER BY m."createdAt" DESC
      LIMIT 1
    )
  `);
}

export type DeliveryStatusValue = "sent" | "delivered" | "read" | "failed";

/**
 * Records the outcome of the send on the exact outbound row that produced it.
 *
 * The previous version updated "the newest outbound row for this waId", which is
 * wrong as soon as two messages are handled at the same time. The gateway now
 * passes the row id, and the wamid Meta returned, so later delivery statuses can
 * be matched to the same row.
 */
export async function recordSupportDelivery(input: {
  outboundId: string | null;
  ok: boolean;
  outboundMessageId?: string | null;
}): Promise<void> {
  const id = (input.outboundId ?? "").trim();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    return;
  }
  const status: DeliveryStatusValue = input.ok ? "sent" : "failed";
  const wamid = (input.outboundMessageId ?? "").trim() || null;
  try {
    await adminDb().execute(sql`
      UPDATE "SupportMessage"
      SET "sendStatus" = ${status},
          "messageId" = COALESCE(${wamid}, "messageId")
      WHERE id = ${id}
    `);
  } catch (error) {
    captureException(error, { tags: { area: "support-delivery-record" } });
  }
}

/**
 * Applies a Meta delivery status (`sent`, `delivered`, `read`, `failed`) to the
 * outbound row that carries that wamid. Status events are idempotent, so they do
 * not need a claim; re-applying the same status changes nothing.
 */
export async function applyDeliveryStatus(input: {
  messageId: string;
  status: DeliveryStatusValue;
}): Promise<boolean> {
  const messageId = (input.messageId ?? "").trim();
  if (!messageId) {
    return false;
  }
  try {
    const rows = (await adminDb().execute(sql`
      UPDATE "SupportMessage"
      SET "sendStatus" = ${input.status}
      WHERE "messageId" = ${messageId} AND direction = 'outbound'
      RETURNING id
    `)) as unknown as { id: string }[];
    return Array.isArray(rows) && rows.length > 0;
  } catch (error) {
    captureException(error, { tags: { area: "support-delivery-status" } });
    return false;
  }
}
