/**
 * Ranks overdue invoices for follow-up and drafts a message in Arabic or English.
 * Pure on purpose: no network, no storage. The view passes in what Stripe returned.
 */
export interface InvoiceLike {
  id: string;
  number?: string | null;
  status?: string | null;
  amount_remaining: number;
  currency: string;
  due_date?: number | null;
  customer_name?: string | null;
  customer_email?: string | null;
  hosted_invoice_url?: string | null;
  attempt_count?: number | null;
}

export type Lang = "ar" | "en";

export type RankedInvoice = InvoiceLike & {
  daysOverdue: number;
  score: number;
  reason: { ar: string; en: string };
};

const DAY = 86_400;

export function daysOverdue(invoice: InvoiceLike, nowSeconds: number): number {
  if (!invoice.due_date) {
    return 0;
  }
  return Math.max(0, Math.floor((nowSeconds - invoice.due_date) / DAY));
}

/**
 * Score grows with the amount still owed and with lateness, and dips after repeated attempts
 * (Stripe's own reminders are already working on those). Ties break on the older due date.
 */
export function rankOverdue(
  invoices: InvoiceLike[],
  nowSeconds: number,
  limit = 20
): RankedInvoice[] {
  return invoices
    .filter(
      (inv) =>
        inv.status === "open" &&
        inv.amount_remaining > 0 &&
        !!inv.due_date &&
        inv.due_date <= nowSeconds
    )
    .map((inv) => {
      const days = daysOverdue(inv, nowSeconds);
      const attempts = Math.max(0, inv.attempt_count ?? 0);
      const score =
        ((inv.amount_remaining / 100) * (1 + Math.min(days, 120) / 30)) /
        (1 + attempts * 0.25);
      return {
        ...inv,
        daysOverdue: days,
        score,
        reason: reasonFor(days, inv.amount_remaining, inv.currency),
      };
    })
    .sort((a, b) => b.score - a.score || (a.due_date ?? 0) - (b.due_date ?? 0))
    .slice(0, limit);
}

export function formatAmount(
  amountMinor: number,
  currency: string,
  lang: Lang
): string {
  const zeroDecimal = [
    "jpy",
    "krw",
    "vnd",
    "clp",
    "xof",
    "xaf",
    "ugx",
    "rwf",
  ].includes(currency.toLowerCase());
  const value = zeroDecimal ? amountMinor : amountMinor / 100;
  try {
    return new Intl.NumberFormat(lang === "ar" ? "ar-AE" : "en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(value);
  } catch {
    return `${value.toFixed(zeroDecimal ? 0 : 2)} ${currency.toUpperCase()}`;
  }
}

export function lateFor(days: number, lang: Lang): string {
  if (lang === "ar") {
    return days < 1
      ? "متأخرة منذ أقل من يوم"
      : days === 1
        ? "متأخرة يوم واحد"
        : `متأخرة ${days} يوم`;
  }
  return days < 1
    ? "overdue by less than a day"
    : days === 1
      ? "1 day overdue"
      : `${days} days overdue`;
}

function reasonFor(days: number, amount: number, currency: string) {
  return {
    ar: `${lateFor(days, "ar")}، والمتبقي ${formatAmount(amount, currency, "ar")}`,
    en: `${lateFor(days, "en")}, ${formatAmount(amount, currency, "en")} outstanding`,
  };
}

export function draftFollowUp(
  inv: RankedInvoice,
  lang: Lang,
  business?: string
): string {
  const businessName = business || signature(lang);
  const name =
    inv.customer_name?.trim() || (lang === "ar" ? "عميلنا العزيز" : "there");
  const amount = formatAmount(inv.amount_remaining, inv.currency, lang);
  const ref = inv.number || inv.id;
  const link = inv.hosted_invoice_url
    ? lang === "ar"
      ? `\nرابط الدفع: ${inv.hosted_invoice_url}`
      : `\nPay online: ${inv.hosted_invoice_url}`
    : "";
  if (lang === "ar") {
    const tone =
      inv.daysOverdue > 30
        ? "نود التنبيه بلطف إلى أن الفاتورة تجاوزت موعد استحقاقها بأكثر من شهر."
        : "نذكّرك بلطف بأن موعد استحقاق الفاتورة قد مضى.";
    return `مرحبًا ${name}،\n\n${tone} الفاتورة رقم ${ref} بمبلغ ${amount} ${lateFor(inv.daysOverdue, "ar")}.${link}\n\nإذا تم الدفع بالفعل فتجاهل هذه الرسالة، وإن احتجت أي توضيح يسعدنا مساعدتك.\n\nمع التحية،\n${businessName}`;
  }
  const tone =
    inv.daysOverdue > 30
      ? "A quick note that this invoice is now more than a month past due."
      : "A friendly reminder that this invoice is now past due.";
  return `Hi ${name},\n\n${tone} Invoice ${ref} for ${amount} is ${lateFor(inv.daysOverdue, "en")}.${link}\n\nIf you've already paid, please ignore this note. Happy to help with any questions.\n\nBest regards,\n${businessName}`;
}

export type UpcomingInvoice = InvoiceLike & { daysUntilDue: number };

/** Open invoices due within `withinDays`, soonest first, then the larger amount. */
export function rankDueSoon(
  invoices: InvoiceLike[],
  nowSeconds: number,
  withinDays = 7,
  limit = 20,
  timeZone?: string
): UpcomingInvoice[] {
  return invoices
    .filter(
      (inv) =>
        inv.status === "open" &&
        inv.amount_remaining > 0 &&
        inv.due_date &&
        inv.due_date > nowSeconds &&
        inv.due_date - nowSeconds <= withinDays * DAY
    )
    .map((inv) => ({
      ...inv,
      daysUntilDue: calendarDaysBetween(
        nowSeconds,
        inv.due_date as number,
        timeZone
      ),
    }))
    .sort(
      (a, b) =>
        (a.due_date ?? 0) - (b.due_date ?? 0) ||
        b.amount_remaining - a.amount_remaining
    )
    .slice(0, limit);
}

export function signature(lang: Lang): string {
  return lang === "ar" ? "فريقنا" : "Our team";
}

/** Whole calendar days from now until the due date, in the merchant's local time: 0 = today, 1 = tomorrow. */
export function calendarDaysBetween(
  nowSeconds: number,
  dueSeconds: number,
  timeZone?: string
): number {
  const formatter =
    timeZone === undefined
      ? undefined
      : new Intl.DateTimeFormat("en-US", {
          timeZone,
          calendar: "gregory",
          numberingSystem: "latn",
          year: "numeric",
          month: "numeric",
          day: "numeric",
        });

  // Project each local date onto UTC midnight so daylight-saving changes do not affect the count.
  function utcMidnight(seconds: number): number {
    const date = new Date(seconds * 1000);
    if (!formatter) {
      return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    }

    const parts = formatter.formatToParts(date);
    const datePartValue = (type: "year" | "month" | "day") =>
      Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(
      datePartValue("year"),
      datePartValue("month") - 1,
      datePartValue("day")
    );
  }

  return (utcMidnight(dueSeconds) - utcMidnight(nowSeconds)) / (DAY * 1000);
}

export function whenDue(days: number, lang: Lang): string {
  if (lang === "ar") {
    return days <= 0
      ? "النهارده"
      : days === 1
        ? "بكرة"
        : days === 2
          ? "بعد يومين"
          : `بعد ${days} أيام`;
  }
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

export function dueSoonReason(inv: UpcomingInvoice, lang: Lang): string {
  const amount = formatAmount(inv.amount_remaining, inv.currency, lang);
  return lang === "ar"
    ? `تستحق ${whenDue(inv.daysUntilDue, "ar")}، والمبلغ ${amount}`
    : `Due ${whenDue(inv.daysUntilDue, "en")}, ${amount}`;
}

/** A gentle pre-due reminder: keeps the relationship warm and avoids the invoice going late. */
export function draftReminder(
  inv: UpcomingInvoice,
  lang: Lang,
  business?: string
): string {
  const businessName = business || signature(lang);
  const name =
    inv.customer_name?.trim() || (lang === "ar" ? "عميلنا العزيز" : "there");
  const amount = formatAmount(inv.amount_remaining, inv.currency, lang);
  const ref = inv.number || inv.id;
  const link = inv.hosted_invoice_url
    ? lang === "ar"
      ? `\nرابط الدفع: ${inv.hosted_invoice_url}`
      : `\nPay online: ${inv.hosted_invoice_url}`
    : "";
  return lang === "ar"
    ? `مرحبًا ${name}،\n\nتذكير ودّي بأن الفاتورة رقم ${ref} بمبلغ ${amount} تستحق ${whenDue(inv.daysUntilDue, "ar")}.${link}\n\nشكرًا لتعاملك معنا.\n${businessName}`
    : `Hi ${name},\n\nA friendly heads-up that invoice ${ref} for ${amount} is due ${whenDue(inv.daysUntilDue, "en")}.${link}\n\nThank you for your business.\n${businessName}`;
}
