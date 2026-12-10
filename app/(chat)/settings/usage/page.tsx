import Link from "next/link";
import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  subscriptionStatusLabel,
  workspaceAccessNotice,
  workspacePlanLabel,
} from "@/lib/billing/presentation";
import { getWorkspaceBilling } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { getLang } from "@/lib/i18n";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";

/** Usage is metered per calendar month in UTC, the same window the quota checks read. */
function currentPeriod() {
  const now = new Date();
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}

function fill(used: number, limit: number) {
  if (limit <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((used / limit) * 100));
}

async function UsageSettingsPageImpl() {
  const context = await getWorkspaceContext();
  if (!context || context.user.type === "guest") {
    redirect("/login");
  }

  const lang = await getLang();
  const ar = lang === "ar";
  const [billing, entitlements] = await Promise.all([
    getWorkspaceBilling(context.organizationId),
    getWorkspaceEntitlements(context.organizationId),
  ]);

  const plan = workspacePlans[entitlements.plan] ?? workspacePlans.free;
  const { start, end } = currentPeriod();
  const status = subscriptionStatusLabel(billing.subscription?.status, lang);
  const planLabel = workspacePlanLabel(entitlements.plan, lang);
  const accessNotice = workspaceAccessNotice(
    entitlements,
    billing.subscription,
    lang
  );

  const rows = [
    {
      key: "messages",
      label: ar ? "رسائل المحادثة" : "Chat messages",
      used: billing?.usage.messages ?? 0,
      limit: plan.monthlyMessages,
    },
    {
      key: "agent",
      label: ar ? "تشغيلات وضع الوكيل" : "Agent runs",
      used: billing?.usage.agentRuns ?? 0,
      limit: plan.monthlyAgentRuns,
    },
    {
      key: "search",
      label: ar ? "عمليات بحث الويب" : "Web searches",
      used: billing?.usage.webSearches ?? 0,
      limit: plan.monthlyWebSearches,
    },
  ];

  const dateFormat = new Intl.DateTimeFormat(ar ? "ar-AE" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const numberFormat = (value: number) =>
    value.toLocaleString(ar ? "ar-AE" : "en-US");

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6"
      dir={ar ? "rtl" : "ltr"}
    >
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">
          {ar ? "الاستخدام والحدود" : "Usage and limits"}
        </h1>
        <p className="text-muted-foreground text-sm">
          {ar
            ? `صلاحياتك الحالية: باقة ${planLabel}. يتصفّر العدّاد أول كل شهر ميلادي بتوقيت UTC.`
            : `Current access: ${planLabel}. Counters reset on the first of each month, UTC.`}
        </p>
      </header>

      <section className="rounded-lg border p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-muted-foreground text-xs tracking-wide uppercase">
              {ar ? "الصلاحيات الحالية" : "Current access"}
            </p>
            <p className="text-xl font-semibold">{planLabel}</p>
          </div>
          <div className="text-end">
            <p className="text-muted-foreground text-xs tracking-wide uppercase">
              {ar ? "حالة الاشتراك المسجّلة" : "Recorded subscription status"}
            </p>
            <p className="text-sm font-medium">{status}</p>
          </div>
          <div className="text-end">
            <p className="text-muted-foreground text-xs tracking-wide uppercase">
              {ar ? "فترة الاستخدام (UTC)" : "Usage period (UTC)"}
            </p>
            <p className="text-sm font-medium">
              {dateFormat.format(start)} —{" "}
              {dateFormat.format(new Date(end.getTime() - 1))}
            </p>
          </div>
        </div>
        {accessNotice ? (
          <p className="text-muted-foreground mt-4 rounded-md border p-3 text-sm">
            {accessNotice}
          </p>
        ) : null}
        {entitlements.isPaid ? null : (
          <p className="text-muted-foreground mt-4 text-sm">
            {ar
              ? "الخطة المجانية تشمل ربط الخدمات المتاحة وقراءة بياناتها في المحادثة. تنفيذ الإجراءات عليها يحتاج وضع الوكيل بخطة مدفوعة."
              : "Free includes available service connections and reading their data in Chat. Actions on those services require Agent mode on a paid plan."}
            <Link className="ms-2 underline" href="/pricing">
              {ar ? "عرض الباقات" : "See plans"}
            </Link>
          </p>
        )}
      </section>

      <section className="flex flex-col gap-5">
        {rows.map((row) => {
          const included = row.limit > 0;
          const remaining = Math.max(0, row.limit - row.used);
          const tight = included && remaining <= Math.max(1, row.limit * 0.1);
          return (
            <div className="rounded-lg border p-5" key={row.key}>
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-medium">{row.label}</p>
                <p className="text-muted-foreground text-sm">
                  {included
                    ? `${numberFormat(row.used)} / ${numberFormat(row.limit)}`
                    : numberFormat(row.used)}
                </p>
              </div>
              <div className="bg-muted mt-3 h-2 w-full overflow-hidden rounded-full">
                <div
                  className={`h-full rounded-full ${tight ? "bg-amber-500" : "bg-blue-500"}`}
                  style={{
                    width: `${included ? fill(row.used, row.limit) : 0}%`,
                  }}
                />
              </div>
              <p className="text-muted-foreground mt-2 text-xs">
                {included
                  ? ar
                    ? `المتبقي ${numberFormat(remaining)}`
                    : `${numberFormat(remaining)} left`
                  : ar
                    ? "غير متاح في باقتك"
                    : "Not included in your plan"}
              </p>
            </div>
          );
        })}
      </section>

      <p className="text-muted-foreground text-xs">
        {ar
          ? "الأرقام تُقرأ من سجل الاستخدام الفعلي لهذه المساحة، وليست تقديرية."
          : "These numbers come from this workspace's real usage log, not an estimate."}
      </p>
    </main>
  );
}

// Tenant-scoped render: data read during this page runs inside the caller's tenant.
export default withTenantPage(UsageSettingsPageImpl);
