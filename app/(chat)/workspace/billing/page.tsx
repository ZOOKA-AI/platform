import Link from "next/link";
import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  billingDateFormatter,
  subscriptionStatusLabel,
  workspaceAccessNotice,
  workspacePlanLabel,
} from "@/lib/billing/presentation";
import { getWorkspaceBilling } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { getLang } from "@/lib/i18n";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";
import { displayWorkspaceName } from "@/lib/workspace-name";

import { ManageSubscriptionButton } from "./manage-subscription";

async function WorkspaceBillingPageImpl({
  searchParams,
}: {
  searchParams: Promise<{ success?: string }>;
}) {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const lang = await getLang();
  const [billing, entitlements] = await Promise.all([
    getWorkspaceBilling(context.organizationId),
    getWorkspaceEntitlements(context.organizationId),
  ]);
  const subscribedPlan =
    billing.subscription &&
    ["active", "trialing"].includes(billing.subscription.status)
      ? billing.subscription.plan
      : "free";
  // Limits follow the same entitlement source as the API routes and the usage
  // page, so every screen shows one plan.
  const planKey = entitlements.plan;
  const plan = workspacePlans[planKey] ?? workspacePlans.free;
  const accessNotice = workspaceAccessNotice(
    entitlements,
    billing.subscription,
    lang
  );
  const dateFormatter = billingDateFormatter(lang);
  const hasExistingSubscription =
    billing.subscription &&
    ["active", "trialing", "past_due"].includes(billing.subscription.status) &&
    billing.subscription.plan !== "free";
  const hasBillingAccount =
    billing.subscription &&
    ["active", "trialing", "past_due"].includes(billing.subscription.status) &&
    !!billing.subscription.externalCustomerId;
  const canUpgrade = context.role === "owner" || context.role === "admin";
  const { success } = await searchParams;
  const isArabic = lang === "ar";
  const remainingMessages = Math.max(
    0,
    plan.monthlyMessages - billing.usage.messages
  );
  const remainingAgentRuns = Math.max(
    0,
    plan.monthlyAgentRuns - billing.usage.agentRuns
  );
  const remainingWebSearches = Math.max(
    0,
    plan.monthlyWebSearches - billing.usage.webSearches
  );

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <div>
        <p className="text-muted-foreground text-sm">
          {displayWorkspaceName(context.workspace.name, lang)}
        </p>
        <h1 className="text-2xl font-semibold">
          {isArabic ? "الباقة والاستخدام" : "Plan and usage"}
        </h1>
      </div>
      {success === "1" && (
        <p className="rounded-md border p-3 text-sm">
          {isArabic
            ? "حالة الاشتراك المسجّلة موضّحة أدناه. تُحدَّث الباقة بعد تأكيد Stripe للاشتراك."
            : "Your recorded subscription status is shown below. Your plan updates after Stripe confirms the subscription."}
        </p>
      )}
      <section className="flex flex-col gap-3 rounded-lg border p-5">
        <h2 className="text-lg font-medium">
          {isArabic
            ? `الصلاحيات الحالية: باقة ${workspacePlanLabel(planKey, lang)}`
            : `Current access: ${workspacePlanLabel(planKey, lang)}`}
        </h2>
        <p className="text-muted-foreground text-sm">
          {isArabic
            ? "حالة الاشتراك المسجّلة: "
            : "Recorded subscription status: "}
          {subscriptionStatusLabel(billing.subscription?.status, lang)}
          {billing.subscription?.periodEnd
            ? isArabic
              ? ` · نهاية الفترة المسجّلة: ${dateFormatter.format(billing.subscription.periodEnd)} (توقيت الإمارات)`
              : ` · Recorded period ends: ${dateFormatter.format(billing.subscription.periodEnd)} (Dubai time)`
            : ""}
        </p>
        {accessNotice ? (
          <p className="text-muted-foreground rounded-md border p-3 text-sm">
            {accessNotice}
          </p>
        ) : null}
        <ul
          aria-label={isArabic ? "الاستخدام الشهري" : "Monthly usage"}
          className="flex flex-col gap-3 text-sm"
        >
          <li>
            {isArabic ? "الرسائل" : "Chat messages"}:{" "}
            {billing.usage.messages.toLocaleString(lang)} /{" "}
            {plan.monthlyMessages.toLocaleString(lang)}
            <span className="text-muted-foreground ms-2">
              {isArabic
                ? `متبقي ${remainingMessages.toLocaleString(lang)}`
                : `${remainingMessages.toLocaleString(lang)} remaining`}
            </span>
          </li>
          <li>
            {isArabic ? "تشغيل الوكيل" : "Agent runs"}:{" "}
            {billing.usage.agentRuns.toLocaleString(lang)} /{" "}
            {plan.monthlyAgentRuns.toLocaleString(lang)}
            <span className="text-muted-foreground ms-2">
              {isArabic
                ? `متبقي ${remainingAgentRuns.toLocaleString(lang)}`
                : `${remainingAgentRuns.toLocaleString(lang)} remaining`}
            </span>
          </li>
          <li>
            {isArabic ? "عمليات البحث" : "Web searches"}:{" "}
            {billing.usage.webSearches.toLocaleString(lang)} /{" "}
            {plan.monthlyWebSearches.toLocaleString(lang)}
            <span className="text-muted-foreground ms-2">
              {isArabic
                ? `متبقي ${remainingWebSearches.toLocaleString(lang)}`
                : `${remainingWebSearches.toLocaleString(lang)} remaining`}
            </span>
          </li>
        </ul>
        {canUpgrade && !hasExistingSubscription && !hasBillingAccount && (
          <Link
            className="bg-primary text-primary-foreground w-fit rounded-md px-4 py-2 font-medium"
            href="/pricing"
          >
            {isArabic ? "ترقية الباقة" : "Upgrade"}
          </Link>
        )}
        {canUpgrade &&
          hasExistingSubscription &&
          hasBillingAccount &&
          subscribedPlan !== "business" && (
            <p className="text-muted-foreground text-sm">
              {isArabic
                ? "راجع تغييرات الباقة المتاحة من إدارة الاشتراك."
                : "Review available plan changes in subscription management."}
            </p>
          )}
        {canUpgrade && hasBillingAccount && (
          <ManageSubscriptionButton lang={lang} />
        )}
        {canUpgrade && hasExistingSubscription && !hasBillingAccount && (
          <p className="text-muted-foreground text-sm">
            {isArabic
              ? "إدارة هذا الاشتراك غير متاحة عبر الإنترنت بعد. "
              : "Online management is not available for this subscription yet. "}
            <Link className="underline" href="/support">
              {isArabic ? "تواصل مع الدعم" : "Contact support"}
            </Link>
          </p>
        )}
      </section>
    </main>
  );
}

// Tenant-scoped render: data read during this page runs inside the caller's tenant.
export default withTenantPage(WorkspaceBillingPageImpl);
