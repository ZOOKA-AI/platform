import type { EntitlementGrant } from "@/lib/saas/entitlements";

type Language = "ar" | "en";
type SubscriptionRecord = { plan: string; status: string } | null | undefined;

export function workspacePlanLabel(plan: string, lang: Language) {
  if (plan === "free") {
    return lang === "ar" ? "المجانية" : "Free";
  }
  if (plan === "pro") {
    return lang === "ar" ? "الاحترافية" : "Pro";
  }
  if (plan === "business") {
    return lang === "ar" ? "الأعمال" : "Business";
  }
  return lang === "ar" ? "غير معروفة" : "Unknown";
}

export function subscriptionStatusLabel(
  status: string | null | undefined,
  lang: Language
) {
  switch (status) {
    case "active":
      return lang === "ar" ? "نشط" : "Active";
    case "trialing":
      return lang === "ar" ? "تجريبي" : "Trial";
    case "past_due":
      return lang === "ar" ? "متأخر السداد" : "Past due";
    case "canceled":
      return lang === "ar" ? "ملغى" : "Canceled";
    case undefined:
    case null:
      return lang === "ar" ? "لا يوجد اشتراك" : "No subscription";
    default:
      return lang === "ar" ? "غير معروفة" : "Unknown";
  }
}

/** Explain a non-subscription grant without presenting it as a payment. */
export function workspaceAccessNotice(
  access: { plan: string; grant: EntitlementGrant },
  subscription: SubscriptionRecord,
  lang: Language
) {
  if (access.grant !== "owner_testing" && access.grant !== "launch_program") {
    return null;
  }
  const ar = lang === "ar";
  const source =
    access.grant === "owner_testing"
      ? ar
        ? "وصول المالك للاختبار"
        : "owner testing access"
      : ar
        ? "برنامج الإطلاق"
        : "the launch program";
  const hasRecordedSubscriptionPlan =
    subscription &&
    ["active", "trialing"].includes(subscription.status) &&
    ["pro", "business"].includes(subscription.plan);
  const recordedSubscription = hasRecordedSubscriptionPlan
    ? ar
      ? `باقة الاشتراك المسجّلة: ${workspacePlanLabel(subscription.plan, lang)} — ${subscriptionStatusLabel(subscription.status, lang)}.`
      : `Recorded subscription plan: ${workspacePlanLabel(subscription.plan, lang)} — ${subscriptionStatusLabel(subscription.status, lang)}.`
    : ar
      ? "لا يوجد اشتراك مدفوع نشط في السجل."
      : "No active paid subscription is recorded.";
  return ar
    ? `صلاحيات باقة ${workspacePlanLabel(access.plan, lang)} متاحة عبر ${source}. ${recordedSubscription}`
    : `${workspacePlanLabel(access.plan, lang)} features are available through ${source}. ${recordedSubscription}`;
}

/** Subscription timestamps use Dubai time; quota calendar months remain UTC. */
export function billingDateFormatter(lang: Language) {
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-AE" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Dubai",
  });
}
