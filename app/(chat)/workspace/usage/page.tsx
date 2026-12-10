import Link from "next/link";
import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  billingDateFormatter,
  subscriptionStatusLabel,
  workspaceAccessNotice,
  workspacePlanLabel,
} from "@/lib/billing/presentation";
import { getWorkspaceBilling, getWorkspaceUsageDetail } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { getLang } from "@/lib/i18n";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

const EVENT_LABELS: Record<string, { ar: string; en: string }> = {
  chat_message: { ar: "رسائل المحادثة", en: "Chat messages" },
  agent_run: { ar: "تشغيلات الوكيل", en: "Agent runs" },
  web_search: { ar: "عمليات بحث الويب", en: "Web searches" },
};

function label(event: string, lang: "ar" | "en") {
  return EVENT_LABELS[event]?.[lang] ?? event;
}

async function UsageReportPageImpl() {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const lang = await getLang();
  const isArabic = lang === "ar";
  const [billing, detail, entitlements] = await Promise.all([
    getWorkspaceBilling(context.organizationId),
    getWorkspaceUsageDetail(context.organizationId),
    getWorkspaceEntitlements(context.organizationId),
  ]);

  const plan = entitlements.plan;
  const status = subscriptionStatusLabel(billing.subscription?.status, lang);
  const periodEnd = billing.subscription?.periodEnd;
  const formatter = billingDateFormatter(lang);
  const accessNotice = workspaceAccessNotice(
    entitlements,
    billing.subscription,
    lang
  );

  const cards = [
    {
      label: isArabic ? "رسائل المحادثة" : "Chat messages",
      value: billing.usage.messages,
    },
    {
      label: isArabic ? "تشغيلات الوكيل" : "Agent runs",
      value: billing.usage.agentRuns,
    },
    {
      label: isArabic ? "عمليات بحث الويب" : "Web searches",
      value: billing.usage.webSearches,
    },
  ];

  return (
    <main
      className="mx-auto w-full max-w-4xl px-4 py-8"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            {isArabic ? "تقرير الاستخدام الشهري" : "Monthly usage report"}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {isArabic
              ? "أرقام مقروءة مباشرة من سجلات الاستخدام والاشتراك الفعلية، بلا تقديرات."
              : "Numbers read directly from the recorded usage and subscription rows, no estimates."}
          </p>
        </div>
        <Link
          className="hover:bg-muted/60 rounded-md border px-3 py-2 text-sm"
          href="/workspace/billing"
        >
          {isArabic ? "الباقة والفوترة" : "Plan and billing"}
        </Link>
      </div>

      <section className="mb-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs">
            {isArabic ? "الصلاحيات الحالية" : "Current access"}
          </p>
          <p className="mt-1 text-lg font-semibold">
            {workspacePlanLabel(plan, lang)}
          </p>
        </div>
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs">
            {isArabic
              ? "حالة الاشتراك المسجّلة"
              : "Recorded subscription status"}
          </p>
          <p className="mt-1 text-lg font-semibold">{status}</p>
        </div>
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs">
            {isArabic
              ? "نهاية فترة الاشتراك المسجّلة (توقيت الإمارات)"
              : "Recorded period ends (Dubai time)"}
          </p>
          <p className="mt-1 text-sm font-semibold">
            {periodEnd
              ? formatter.format(periodEnd)
              : isArabic
                ? "غير محدد"
                : "Not set"}
          </p>
        </div>
      </section>

      {accessNotice ? (
        <p className="text-muted-foreground mb-6 rounded-md border p-3 text-sm">
          {accessNotice}
        </p>
      ) : null}

      <section className="mb-6 grid gap-3 sm:grid-cols-3">
        {cards.map((card) => (
          <div className="bg-muted/30 rounded-xl border p-4" key={card.label}>
            <p className="text-muted-foreground text-xs">{card.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {card.value.toLocaleString(isArabic ? "ar-AE" : "en-GB")}
            </p>
          </div>
        ))}
      </section>

      <section className="mb-6">
        <h2 className="mb-3 font-medium">
          {isArabic
            ? "توزيع الاستخدام هذا الشهر"
            : "Usage breakdown this month"}
        </h2>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-muted/60 text-muted-foreground text-xs">
                <th className="p-3 text-start">
                  {isArabic ? "النوع" : "Type"}
                </th>
                <th className="p-3 text-start">
                  {isArabic ? "الكمية" : "Quantity"}
                </th>
                <th className="p-3 text-start">
                  {isArabic ? "عدد الأحداث" : "Entries"}
                </th>
              </tr>
            </thead>
            <tbody>
              {detail.breakdown.length > 0 ? (
                detail.breakdown.map((row) => (
                  <tr className="border-t" key={row.event}>
                    <td className="p-3">{label(row.event, lang)}</td>
                    <td className="p-3 tabular-nums">
                      {row.total.toLocaleString()}
                    </td>
                    <td className="p-3 tabular-nums">{row.entries}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    className="text-muted-foreground p-6 text-center"
                    colSpan={3}
                  >
                    {isArabic
                      ? "لا توجد أحداث مسجلة هذا الشهر بعد."
                      : "No recorded events this month yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 font-medium">
          {isArabic ? "آخر الأحداث" : "Recent events"}
        </h2>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-muted/60 text-muted-foreground text-xs">
                <th className="p-3 text-start">
                  {isArabic ? "الحدث" : "Event"}
                </th>
                <th className="p-3 text-start">
                  {isArabic ? "الكمية" : "Quantity"}
                </th>
                <th className="p-3 text-start">
                  {isArabic ? "الوقت" : "Time"}
                </th>
              </tr>
            </thead>
            <tbody>
              {detail.recent.length > 0 ? (
                detail.recent.map((row) => (
                  <tr className="border-t" key={row.id}>
                    <td className="p-3">{label(row.event, lang)}</td>
                    <td className="p-3 tabular-nums">{row.quantity}</td>
                    <td className="text-muted-foreground p-3">
                      {formatter.format(row.createdAt)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    className="text-muted-foreground p-6 text-center"
                    colSpan={3}
                  >
                    {isArabic ? "لا توجد أحداث بعد." : "No events yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-muted-foreground mt-6 text-xs">
        {isArabic
          ? "الباقة الحالية تعكس صلاحيات مساحة عملك الفعلية. تُقرأ أرقام الاستخدام وتفاصيل الاشتراك المسجلة عند فتح الصفحة. لا تُسجّل هنا تكلفة الدولار، لذا لا تُعرض تقديرات مالية."
          : "Your current plan reflects the access available to this workspace. Recorded usage and subscription details are read when the page opens. Dollar costs are not recorded here, so no monetary estimates are shown."}
      </p>
    </main>
  );
}

// Tenant-scoped render: data read during this page runs inside the caller's tenant.
export default withTenantPage(UsageReportPageImpl);
