import {
  Bot,
  Cable,
  CalendarClock,
  FolderKanban,
  MessageSquareText,
  Plug,
  Sparkles,
  Wallet,
} from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { WorkspaceLauncher } from "@/components/workspace-launcher";
import { listAgents } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { listSchedules } from "@/lib/agents/schedule";
import { getPlatformRole } from "@/lib/auth/platform-role";
import { platformRoleSatisfies } from "@/lib/auth/platform-role-policy";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  integrationLabel,
  relativeTime,
  type Section,
  section,
  summarizeAgents,
  summarizeIntegrations,
  summarizeSchedules,
} from "@/lib/dashboard/sections";
import { getChatsByOrganizationId } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import {
  ensureWalletForCurrentPeriod,
  readWallet,
} from "@/lib/db/token-wallets";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { listProjects } from "@/lib/projects/store";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";
import { displayWorkspaceName } from "@/lib/workspace-name";

export const metadata: Metadata = { title: "الرئيسية" };

type Lang = "ar" | "en";

const PLAN_NAMES_AR: Record<string, string> = {
  free: "المجانية",
  pro: "الاحترافية",
  business: "الأعمال",
};

function Page() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Dashboard />
    </Suspense>
  );
}

async function Dashboard() {
  const [context, lang] = await Promise.all([getWorkspaceContext(), getLang()]);
  if (!context) {
    redirect("/login");
  }
  const ar = lang === "ar";
  const t = (arabic: string, english: string) => (ar ? arabic : english);
  const email = context.user.email ?? "";
  const firstName = email.includes("@") ? email.split("@")[0] : "";
  const platformRole =
    context.user.type === "guest"
      ? null
      : await getPlatformRole(context.user.id);
  const storageKey = `zooka:pinned-tools:${context.user.id}:${context.organizationId}`;

  return (
    <main
      className="relative mx-auto flex w-full max-w-6xl flex-col gap-5 px-3 pt-3 pb-6 sm:px-4 md:gap-6 md:px-6 md:pt-6"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      <section className="relative isolate overflow-hidden rounded-[1.5rem] border border-indigo-400/30 bg-[linear-gradient(125deg,#101835_0%,#1d1944_56%,#132951_100%)] p-4 text-white shadow-lg shadow-indigo-950/15 sm:p-6 md:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute end-0 -top-20 -z-10 size-64 rounded-full bg-blue-500/25 blur-3xl"
        />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p
              className="truncate text-xs text-indigo-100/85 sm:text-sm"
              dir="auto"
            >
              {displayWorkspaceName(context.workspace.name, lang)}
            </p>
            <h1 className="mt-1 text-xl font-bold tracking-tight break-words sm:text-2xl md:text-3xl">
              {t("أهلاً بك في زوكا", "Welcome to Zooka")}
              {firstName && (
                <span
                  className="ms-2 inline-block max-w-full align-baseline text-sm font-medium text-indigo-100 md:text-base"
                  dir="auto"
                >
                  {firstName}
                </span>
              )}
            </h1>
          </div>
          <Image
            alt=""
            className="size-12 shrink-0 rounded-2xl sm:size-16"
            height={64}
            priority
            src="/brand/app-icon-512.png"
            width={64}
          />
        </div>
        <form
          action="/"
          className="mt-3 flex max-w-2xl gap-2 sm:mt-4"
          method="get"
        >
          <label className="sr-only" htmlFor="home-prompt">
            {t("اكتب طلبك", "Type your request")}
          </label>
          <input
            className="h-12 min-w-0 flex-1 rounded-xl border border-white/20 bg-white/10 px-3 text-base outline-none placeholder:text-indigo-100/80 focus-visible:ring-2 focus-visible:ring-sky-300"
            id="home-prompt"
            name="prompt"
            placeholder={t(
              "ما الذي تريد إنجازه مع زوكا؟",
              "What can Zooka help you with?"
            )}
            required
          />
          <button
            className="h-12 shrink-0 rounded-xl bg-indigo-500 px-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-400 focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:outline-none sm:px-5"
            type="submit"
          >
            {t("اسأل زوكا", "Ask Zooka")}
          </button>
        </form>
      </section>

      <WorkspaceLauncher
        isPlatformAdmin={platformRoleSatisfies(platformRole, "admin")}
        key={storageKey}
        lang={lang}
        role={context.role}
        storageKey={storageKey}
      />

      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className="bg-muted/40 h-28 animate-pulse rounded-2xl"
          />
        }
      >
        <DashboardDetails context={context} lang={lang} />
      </Suspense>
    </main>
  );
}

async function DashboardDetails({
  context,
  lang,
}: {
  context: NonNullable<Awaited<ReturnType<typeof getWorkspaceContext>>>;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const t = (arabic: string, english: string) => (ar ? arabic : english);
  const org = context.organizationId;

  const [agents, projects, chats, schedules, integrations, plan, wallet] =
    await Promise.all([
      section(
        async () =>
          summarizeAgents(
            await withCommanderScope(
              org,
              () => listAgents(org),
              context.user.id
            )
          ),
        "agents"
      ),
      // Same AgentProject source as /workspace/projects, which the card links to.
      section(
        async () =>
          await withCommanderScope(
            org,
            () => listProjects(org),
            context.user.id
          ),
        "projects"
      ),
      section(
        async () =>
          (
            await getChatsByOrganizationId({
              organizationId: org,
              userId: context.user.id,
              limit: 5,
              startingAfter: null,
              endingBefore: null,
            })
          ).chats,
        "chats"
      ),
      section(
        async () => summarizeSchedules(await listSchedules(org, 50)),
        "schedules"
      ),
      section(
        async () => summarizeIntegrations(await getLiveIntegrationStatus(org)),
        "integrations"
      ),
      section(() => getWorkspaceEntitlements(org), "plan"),
      section(() => readWallet(org), "wallet"),
    ]);

  // A paid or launch-program workspace is entitled to tokens for the current
  // period even before the first Stripe invoice exists. Provision idempotently
  // so the dashboard shows the real allowance instead of "no wallet".
  const fundedWallet = plan.ok
    ? await section(
        () => ensureWalletForCurrentPeriod(org, plan.data.plan),
        "wallet_grant"
      )
    : wallet;

  return (
    <>
      {/* Stats */}
      <section
        aria-label={t("نظرة سريعة", "At a glance")}
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <Stat
          label={t("الوكلاء النشطون", "Active agents")}
          lang={lang}
          value={
            agents.ok ? `${agents.data.active}/${agents.data.total}` : null
          }
        />
        <Stat
          label={t("المشاريع", "Projects")}
          lang={lang}
          value={projects.ok ? String(projects.data.length) : null}
        />
        <Stat
          label={t("أتمتة مفعّلة", "Automations on")}
          lang={lang}
          value={schedules.ok ? String(schedules.data.enabled) : null}
        />
        <Stat
          label={t("تكاملات متصلة", "Integrations")}
          lang={lang}
          value={
            integrations.ok ? String(integrations.data.connected.length) : null
          }
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Agents */}
        <Card
          action={{ href: "/workspace/agents", label: t("إدارة", "Manage") }}
          icon={Bot}
          title={t("وكلائي", "My agents")}
        >
          <SectionBody
            empty={t(
              "لا يوجد وكلاء بعد. أنشئ أول وكيل وحدد أدواته.",
              "No agents yet. Create one and choose its tools."
            )}
            lang={lang}
            section={agents.ok ? { ok: true, data: agents.data.top } : agents}
          >
            {(rows) => (
              <ul className="flex flex-col divide-y">
                {rows.map((agent) => (
                  <li
                    className="flex items-center justify-between gap-3 py-2.5"
                    key={agent.id}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {agent.name}
                      </p>
                      <p className="text-muted-foreground truncate text-xs">
                        {agent.role} · {relativeTime(agent.lastSeenAt, lang)}
                      </p>
                    </div>
                    <StatusPill lang={lang} status={agent.status} />
                  </li>
                ))}
              </ul>
            )}
          </SectionBody>
        </Card>

        {/* Recent chats */}
        <Card
          action={{ href: "/", label: t("محادثة جديدة", "New chat") }}
          icon={MessageSquareText}
          title={t("آخر المحادثات", "Recent chats")}
        >
          <SectionBody
            empty={t("لم تبدأ أي محادثة بعد.", "No conversations yet.")}
            lang={lang}
            section={chats}
          >
            {(rows) => (
              <ul className="flex flex-col divide-y">
                {rows.map((chat) => (
                  <li key={chat.id}>
                    <Link
                      className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:text-violet-300"
                      href={`/chat/${chat.id}`}
                    >
                      <span className="truncate">{chat.title}</span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {relativeTime(chat.createdAt, lang)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </SectionBody>
        </Card>

        {/* Projects */}
        <Card
          action={{ href: "/workspace/projects", label: t("الكل", "All") }}
          icon={FolderKanban}
          title={t("المشاريع الأخيرة", "Recent projects")}
        >
          <SectionBody
            empty={t("لا توجد مشاريع بعد.", "No projects yet.")}
            lang={lang}
            section={
              projects.ok
                ? { ok: true, data: projects.data.slice(0, 4) }
                : projects
            }
          >
            {(rows) => (
              <ul className="flex flex-col divide-y">
                {rows.map((project) => (
                  <li
                    className="flex items-center justify-between gap-3 py-2.5"
                    key={project.id}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {project.name}
                      </p>
                      <p className="text-muted-foreground truncate text-xs">
                        {project.summary ?? ""}
                      </p>
                    </div>
                    <StatusPill lang={lang} status={project.status} />
                  </li>
                ))}
              </ul>
            )}
          </SectionBody>
        </Card>

        {/* Automations */}
        <Card
          action={{ href: "/workspace/schedules", label: t("إدارة", "Manage") }}
          icon={CalendarClock}
          title={t("الأتمتة القادمة", "Upcoming automations")}
        >
          <SectionBody
            empty={t(
              "لا توجد مهام مجدولة مفعّلة.",
              "No enabled scheduled tasks."
            )}
            lang={lang}
            section={
              schedules.ok
                ? { ok: true, data: schedules.data.upcoming }
                : schedules
            }
          >
            {(rows) => (
              <ul className="flex flex-col divide-y">
                {rows.map((row) => (
                  <li
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                    key={row.id}
                  >
                    <span className="truncate">{row.title}</span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {relativeTime(row.nextRunAt, lang)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SectionBody>
        </Card>

        {/* Integrations */}
        <Card
          action={{
            href: "/settings/integrations",
            label: t("إدارة التكاملات", "Manage"),
          }}
          icon={Plug}
          title={t("التكاملات المتصلة", "Connected integrations")}
        >
          {integrations.ok ? (
            integrations.data.connected.length === 0 &&
            integrations.data.needsReconnect.length === 0 ? (
              <Empty
                text={t("لم تربط أي خدمة بعد.", "No services connected yet.")}
              />
            ) : (
              <ul className="flex flex-wrap gap-2">
                {integrations.data.connected.map((id) => (
                  <li
                    className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300"
                    key={id}
                  >
                    <Cable aria-hidden="true" className="size-3.5" />
                    {integrationLabel(id, lang)} · {t("متصل", "connected")}
                  </li>
                ))}
                {integrations.data.needsReconnect.map((id) => (
                  <li
                    className="flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300"
                    key={id}
                  >
                    {integrationLabel(id, lang)} ·{" "}
                    {t("يحتاج إعادة ربط", "reconnect")}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <Unavailable lang={lang} />
          )}
        </Card>

        {/* Plan and wallet */}
        <Card
          action={{
            href: "/workspace/billing",
            label: t("الفوترة", "Billing"),
          }}
          icon={Wallet}
          title={t("الباقة والرصيد", "Plan and balance")}
        >
          {plan.ok ? (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground text-xs">
                  {t("الباقة", "Plan")}
                </dt>
                <dd className="font-semibold">
                  {ar
                    ? (PLAN_NAMES_AR[plan.data.plan] ?? plan.data.plan)
                    : (workspacePlans[plan.data.plan]?.name ?? plan.data.plan)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">
                  {t("تشغيلات الوكيل المتبقية", "Agent runs left")}
                </dt>
                <dd className="font-semibold">
                  {plan.data.agentRunsRemaining}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground text-xs">
                  {t("محفظة التوكنز", "Token wallet")}
                </dt>
                <dd className="font-semibold">
                  {fundedWallet.ok
                    ? fundedWallet.data
                      ? Number(
                          fundedWallet.data.weighted_remaining
                        ).toLocaleString(ar ? "ar" : "en")
                      : t(
                          "لا توجد محفظة لهذه المساحة",
                          "No wallet for this workspace"
                        )
                    : t("غير متاح الآن", "Unavailable right now")}
                </dd>
              </div>
            </dl>
          ) : (
            <Unavailable lang={lang} />
          )}
        </Card>
      </div>

      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Sparkles aria-hidden="true" className="size-3.5" />
        {t(
          "كل الأرقام هنا من بيانات مساحتك الحقيقية. القسم الذي يتعذّر تحميله يظهر كـ«غير متاح» بدل رقم تقديري.",
          "Every number here comes from your workspace. A section that fails to load says so instead of showing an estimate."
        )}
      </p>
    </>
  );
}

function Stat({
  label,
  value,
  lang,
}: {
  label: string;
  value: string | null;
  lang: Lang;
}) {
  return (
    <div className="bg-card/60 rounded-2xl border p-4">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">
        {value ?? (
          <span className="text-muted-foreground text-sm font-normal">
            {lang === "ar" ? "غير متاح" : "Unavailable"}
          </span>
        )}
      </p>
    </div>
  );
}

function Card({
  title,
  icon: Icon,
  action,
  children,
}: {
  title: string;
  icon: typeof Bot;
  action?: { href: string; label: string };
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card/60 flex min-w-0 flex-col gap-3 rounded-2xl border p-4 md:p-5">
      <header className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon aria-hidden="true" className="size-4 text-violet-400" />
          {title}
        </h2>
        {action ? (
          <Link
            className="inline-flex min-h-11 items-center px-1 text-xs text-violet-300 hover:underline"
            href={action.href}
          >
            {action.label}
          </Link>
        ) : null}
      </header>
      {children}
    </section>
  );
}

function SectionBody<T>({
  section: data,
  empty,
  lang,
  children,
}: {
  section: Section<T[]>;
  empty: string;
  lang: Lang;
  children: (rows: T[]) => React.ReactNode;
}) {
  if (!data.ok) {
    return <Unavailable lang={lang} />;
  }
  if (data.data.length === 0) {
    return <Empty text={empty} />;
  }
  return <>{children(data.data)}</>;
}

function Empty({ text }: { text: string }) {
  return (
    <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-center text-sm">
      {text}
    </p>
  );
}

function Unavailable({ lang }: { lang: Lang }) {
  return (
    <p
      className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-center text-sm text-amber-200/90"
      role="status"
    >
      {lang === "ar"
        ? "تعذّر تحميل هذا القسم الآن. حدّث الصفحة بعد قليل."
        : "This section could not load. Refresh in a moment."}
    </p>
  );
}

function StatusPill({ status, lang }: { status: string; lang: Lang }) {
  const map: Record<string, { ar: string; en: string; cls: string }> = {
    active: {
      ar: "يعمل",
      en: "Active",
      cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    },
    paused: {
      ar: "متوقف",
      en: "Paused",
      cls: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    },
    disabled: {
      ar: "معطّل",
      en: "Disabled",
      cls: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    },
    revoked: {
      ar: "ملغى",
      en: "Revoked",
      cls: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    },
  };
  const entry = map[status] ?? {
    ar: status,
    en: status,
    cls: "border-border bg-muted text-muted-foreground",
  };
  return (
    <span
      className={`shrink-0 rounded-full border px-2.5 py-1 text-xs ${entry.cls}`}
    >
      {lang === "ar" ? entry.ar : entry.en}
    </span>
  );
}

function DashboardSkeleton() {
  return (
    <div
      aria-busy="true"
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6"
    >
      <div className="bg-muted/50 h-44 animate-pulse rounded-3xl" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {["first", "second", "third", "fourth", "fifth", "sixth"].map(
          (slot) => (
            <div
              className="bg-muted/40 h-24 animate-pulse rounded-2xl"
              key={slot}
            />
          )
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {["first", "second", "third"].map((slot) => (
          <div
            className="bg-muted/40 h-48 animate-pulse rounded-2xl"
            key={slot}
          />
        ))}
      </div>
    </div>
  );
}

export default withTenantPage(Page);
