import { type ReactNode, Suspense } from "react";

import { ControlPanel } from "@/components/admin/control-panel";
import { KpiCard } from "@/components/admin/dashboard/kpi-card";
import { RefreshButton } from "@/components/admin/dashboard/refresh-button";
import { ServiceTable } from "@/components/admin/dashboard/service-table";
import { TrendChart } from "@/components/admin/dashboard/trend-chart";
import { MetricGrid, SectionView } from "@/components/admin/ui";
import {
  type CommandCenter,
  getCommandCenter,
} from "@/lib/admin/command-center";
import { getCommandOverview } from "@/lib/admin/overview";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import type { AdminSection } from "@/lib/admin/types";
import type { Lang } from "@/lib/i18n";

import { OverviewSkeleton } from "./overview-skeleton";

export const metadata = { title: "مركز القيادة — ZOOKA-AI" };

const PAGE_BUDGET_MS = 9000;

async function load<T>(run: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), PAGE_BUDGET_MS);
      }),
      run(),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function Unavailable({ lang }: { lang: Lang }) {
  return (
    <div
      className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 text-sm text-amber-200"
      role="status"
    >
      {lang === "ar"
        ? "هذا القسم غير متاح الآن."
        : "This section is unavailable right now."}{" "}
      <a className="font-medium underline" href="/admin">
        {lang === "ar" ? "إعادة المحاولة" : "Retry"}
      </a>
    </div>
  );
}

function Panel({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04]">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
        <p className="text-xs font-medium text-white/60">{title}</p>
        {hint ? (
          <span className="text-[10px] text-white/35">{hint}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function number(value: number | null): string {
  return value === null ? "—" : new Intl.NumberFormat("en-US").format(value);
}

function UsersPanel({ data, lang }: { data: CommandCenter; lang: Lang }) {
  const users = data.users;
  const rows = [
    { ar: "إجمالي صفوف المستخدمين", en: "Total user rows", value: users.total },
    { ar: "مسجلون حقيقيون", en: "Real registrations", value: users.real },
    { ar: "جلسات ضيوف", en: "Guest sessions", value: users.guests },
    {
      ar: "حسابات داخلية/اختبار",
      en: "Internal / test",
      value: users.internal,
    },
    {
      ar: "مسجلون جدد (7 أيام)",
      en: "New real (7 days)",
      value: users.newReal7d,
    },
    { ar: "نشطون (7 أيام)", en: "Active (7 days)", value: users.active7d },
  ];

  return (
    <Panel
      hint={
        lang === "ar"
          ? "بلا ضيوف أو حسابات اختبار"
          : "guests and fixtures excluded"
      }
      title={lang === "ar" ? "المستخدمون" : "Users"}
    >
      {users.reason ? (
        <p className="px-4 py-3 text-[11px] text-amber-300">{users.reason}</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {rows.map((row) => (
            <li
              className="flex items-center justify-between px-4 py-2"
              key={row.en}
            >
              <span className="text-[12px] text-white/70">
                {lang === "ar" ? row.ar : row.en}
              </span>
              <span className="text-[13px] font-semibold text-white tabular-nums">
                {number(row.value)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {users.plans.length > 0 ? (
        <div className="border-t border-white/10 px-4 py-2">
          <p className="mb-1 text-[10px] text-white/35">
            {lang === "ar"
              ? "الاشتراكات بالخطة والحالة"
              : "Subscriptions by plan and status"}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {users.plans.map((plan) => (
              <span
                className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/70"
                key={`${plan.plan}-${plan.status}`}
              >
                {plan.plan} · {plan.status}:{" "}
                <span className="text-white tabular-nums">{plan.count}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

function ApprovalsPanel({ data, lang }: { data: CommandCenter; lang: Lang }) {
  return (
    <Panel
      hint={
        data.approvals.pending === null
          ? undefined
          : `${data.approvals.pending}`
      }
      title={lang === "ar" ? "طلبات بانتظار الاعتماد" : "Awaiting approval"}
    >
      {data.approvals.reason ? (
        <p className="px-4 py-3 text-[11px] text-amber-300">
          {data.approvals.reason}
        </p>
      ) : data.approvals.items.length === 0 ? (
        <p className="px-4 py-4 text-[12px] text-white/50">
          {lang === "ar" ? "لا توجد طلبات حالياً." : "No requests right now."}
        </p>
      ) : (
        <ul className="divide-y divide-white/5">
          {data.approvals.items.map((item) => (
            <li
              className="flex items-center justify-between gap-2 px-4 py-2"
              key={item.id}
            >
              <span className="truncate text-[12px] text-white/70">
                {item.reason ?? item.id.slice(0, 8)}
              </span>
              <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/60">
                {item.status}
              </span>
            </li>
          ))}
        </ul>
      )}
      <a
        className="block border-t border-white/10 px-4 py-2 text-[11px] text-violet-300 hover:text-violet-200"
        href="/admin/command"
      >
        {lang === "ar" ? "فتح مركز الاعتمادات ←" : "Open approvals ←"}
      </a>
    </Panel>
  );
}

function AuditPanel({ data, lang }: { data: CommandCenter; lang: Lang }) {
  return (
    <Panel
      hint="PlatformAuditLog"
      title={lang === "ar" ? "أحدث الإجراءات الإدارية" : "Latest admin actions"}
    >
      {data.audit.reason ? (
        <p className="px-4 py-3 text-[11px] text-amber-300">
          {data.audit.reason}
        </p>
      ) : data.audit.items.length === 0 ? (
        <p className="px-4 py-4 text-[12px] text-white/50">
          {lang === "ar" ? "لا سجلات بعد." : "No entries yet."}
        </p>
      ) : (
        <ul className="divide-y divide-white/5">
          {data.audit.items.map((item) => (
            <li
              className="flex items-center justify-between gap-2 px-4 py-2"
              key={item.id}
            >
              <div className="min-w-0">
                <p className="truncate text-[12px] text-white/80">
                  {item.action}
                </p>
                <p className="truncate text-[10px] text-white/35">
                  {item.target ?? "—"}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[10px] text-white/40">
                  {item.createdAt.slice(0, 16).replace("T", " ")}
                </p>
                <p
                  className={`text-[10px] ${item.outcome === "failure" ? "text-rose-300" : "text-emerald-300/80"}`}
                >
                  {item.outcome ?? "—"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function FinanceCard({
  block,
  lang,
  title,
}: {
  block: CommandCenter["revenue"];
  lang: Lang;
  title: string;
}) {
  const hasValue =
    (block.state === "ok" || block.state === "empty") &&
    typeof block.current === "number";
  const label =
    block.state === "not_connected"
      ? lang === "ar"
        ? "غير متصل"
        : "Not connected"
      : lang === "ar"
        ? "غير متاحة"
        : "Unavailable";
  const amount = hasValue
    ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: block.currency ?? "USD",
        maximumFractionDigits: 2,
      }).format(block.current as number)
    : null;
  const delta = block.deltaPct;

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-white/60">{title}</p>
        {block.mode === "test" ? (
          <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] text-amber-300">
            {lang === "ar" ? "وضع تجريبي" : "Test mode"}
          </span>
        ) : null}
      </div>
      {amount ? (
        <p className="mt-1 text-xl font-semibold text-white tabular-nums">
          {amount}
          {typeof delta === "number" ? (
            <span
              className={`ms-2 text-[11px] ${delta >= 0 ? "text-emerald-300" : "text-rose-300"}`}
            >
              {delta >= 0 ? "▲" : "▼"} {Math.abs(delta)}%
            </span>
          ) : null}
        </p>
      ) : (
        <p className="mt-1 text-sm font-semibold text-amber-300">{label}</p>
      )}
      {block.reason ? (
        <p className="mt-1 text-[10px] text-white/40">{block.reason}</p>
      ) : null}
      {block.source ? (
        <p className="mt-1 font-mono text-[10px] text-white/30" dir="ltr">
          {block.source}
        </p>
      ) : null}
    </div>
  );
}

async function CommandCenterContent({
  lang,
  loadCenter,
}: {
  lang: Lang;
  loadCenter: () => Promise<CommandCenter>;
}) {
  const data = await load(loadCenter);
  if (!data) {
    return <Unavailable lang={lang} />;
  }

  const seriesOf = (key: string) =>
    data.kpis.find((kpi) => kpi.key === key)?.series ?? [];
  const updated = data.generatedAt.slice(0, 16).replace("T", " ");

  return (
    <div className="flex flex-col gap-4">
      <ControlPanel lang={lang} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-medium text-emerald-300">
            <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
            {lang === "ar"
              ? "بيانات مباشرة من الإنتاج"
              : "Live from production"}
          </span>
          <span className="text-[10px] text-white/35">
            {lang === "ar" ? "آخر تحديث" : "Updated"} {updated} UTC
          </span>
        </div>
        <RefreshButton
          generatedAt={data.generatedAt}
          label={lang === "ar" ? "تحديث الآن" : "Refresh now"}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {data.kpis.map((kpi) => (
          <KpiCard key={kpi.key} kpi={kpi} lang={lang} />
        ))}
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <TrendChart
          lang={lang}
          series={seriesOf("chats")}
          title={lang === "ar" ? "المحادثات اليومية" : "Daily conversations"}
        />
        <TrendChart
          lang={lang}
          series={seriesOf("messages")}
          title={lang === "ar" ? "الرسائل اليومية" : "Daily messages"}
        />
        <TrendChart
          lang={lang}
          series={seriesOf("usage")}
          title={lang === "ar" ? "أحداث الاستخدام" : "Usage events"}
        />
        <TrendChart
          lang={lang}
          series={seriesOf("failures")}
          title={lang === "ar" ? "الأخطاء اليومية" : "Daily failures"}
          tone="rose"
        />
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <ServiceTable lang={lang} services={data.services} />
        <UsersPanel data={data} lang={lang} />
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <ApprovalsPanel data={data} lang={lang} />
        <AuditPanel data={data} lang={lang} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <FinanceCard
          block={data.revenue}
          lang={lang}
          title={lang === "ar" ? "الإيراد (30 يومًا)" : "Revenue (30 days)"}
        />
        <FinanceCard
          block={data.cost}
          lang={lang}
          title={
            lang === "ar" ? "تكلفة الاستضافة (7 أيام)" : "Hosting cost (7 days)"
          }
        />
      </div>
    </div>
  );
}

async function WorkspaceContent({
  lang,
  loadSection,
}: {
  lang: Lang;
  loadSection: () => Promise<AdminSection>;
}) {
  const overview = await load(loadSection);
  if (!overview) {
    return <Unavailable lang={lang} />;
  }

  return <MetricGrid lang={lang} metrics={overview.metrics} />;
}

export default async function AdminOverviewPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }

  const lang = admin.lang;

  return (
    <div className="flex flex-col gap-8">
      <SectionView
        description={
          lang === "ar"
            ? "بيانات مباشرة من جميع خدمات المنصة. كل رقم من مصدره، وما لا يُقرأ يظهر غير متاح بسببه."
            : "Live data from every platform service. Each number shows its source; an unreadable metric shows why."
        }
        lang={lang}
        title={lang === "ar" ? "لوحة الأدمن" : "Admin dashboard"}
      >
        <Suspense fallback={<OverviewSkeleton lang={lang} />}>
          <CommandCenterContent
            lang={lang}
            loadCenter={() => getCommandCenter(admin.platformRole, admin)}
          />
        </Suspense>
      </SectionView>

      <SectionView
        description={
          lang === "ar"
            ? "الأرقام أدناه محصورة في مساحة عملك، لا المنصة كاملة."
            : "The numbers below are scoped to your own workspace, not the whole platform."
        }
        lang={lang}
        title={lang === "ar" ? "مساحة عملك فقط" : "Your workspace only"}
      >
        <Suspense fallback={<OverviewSkeleton lang={lang} />}>
          <WorkspaceContent
            lang={lang}
            loadSection={() =>
              getCommandOverview(admin.organizationId, admin.userId)
            }
          />
        </Suspense>
      </SectionView>
    </div>
  );
}
