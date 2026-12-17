import type { Lang } from "@/lib/i18n";

/**
 * Which limit refused a chat message, said plainly.
 *
 * Four different limits shared one code (`rate_limit:chat`) and one sentence - "You have exceeded
 * your maximum number of messages for the day" - although none of them is daily: an IP limit of
 * 30 per hour, a per-user limit per hour (10 on the free plan), the plan's monthly message quota,
 * and the monthly agent-run quota. A tester who sent 10 messages in an hour was told to come back
 * tomorrow. The code stays the same for client compatibility; the cause names the real limit, the
 * real number and when it resets, and Retry-After carries the wait in seconds.
 */
export type ChatLimitKind = "ip_hourly" | "user_hourly" | "monthly_messages";

export interface ChatLimitInfo {
  limit?: number;
  used?: number;
  retryAfterSeconds?: number;
}

export function chatLimitMessage(
  kind: ChatLimitKind,
  lang: Lang,
  info: ChatLimitInfo = {}
): string {
  const limit = info.limit;
  if (lang === "ar") {
    switch (kind) {
      case "ip_hourly":
        return "وصل عدد الطلبات من هذا الاتصال إلى حد الساعة. حاول بعد قليل.";
      case "user_hourly":
        return `وصلت إلى حد الرسائل في الساعة${limit ? ` (${limit} رسائل)` : ""} لخطتك. يتجدد الحد تلقائيًا خلال أقل من ساعة.`;
      case "monthly_messages":
        return `وصلت مساحة العمل إلى حد الرسائل الشهري${limit ? ` (${limit})` : ""}. يتجدد مع بداية الدورة القادمة أو بترقية الخطة.`;
      default:
        throw new Error("Unknown chat limit");
    }
  }
  switch (kind) {
    case "ip_hourly":
      return "Too many requests from this connection in the last hour. Try again shortly.";
    case "user_hourly":
      return `You reached your plan's hourly message limit${limit ? ` (${limit} messages)` : ""}. It resets automatically within the hour.`;
    case "monthly_messages":
      return `This workspace reached its monthly message limit${limit ? ` (${limit})` : ""}. It resets next billing cycle, or upgrade the plan.`;
    default:
      throw new Error("Unknown chat limit");
  }
}

export function chatLimitResponse(
  kind: ChatLimitKind,
  lang: Lang,
  info: ChatLimitInfo = {}
): Response {
  const retryAfter =
    info.retryAfterSeconds ?? (kind === "monthly_messages" ? undefined : 3600);
  console.info(
    JSON.stringify({
      event: "chat_limit_refused",
      kind,
      limit: info.limit ?? null,
      used: info.used ?? null,
    })
  );
  return Response.json(
    {
      code: "rate_limit:chat",
      message: chatLimitMessage(kind, "en", info),
      cause: chatLimitMessage(kind, lang, info),
      limit: { kind, max: info.limit ?? null, used: info.used ?? null },
    },
    {
      status: 429,
      headers: retryAfter ? { "Retry-After": String(retryAfter) } : undefined,
    }
  );
}
