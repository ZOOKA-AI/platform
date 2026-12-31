import "server-only";

import { sql } from "drizzle-orm";

import { limited } from "@/lib/admin/db-limit";
import {
  type FinanceBlock,
  readHostingCost,
  readRevenue,
} from "@/lib/admin/finance";
import {
  type AdminPersonalViewer,
  adminApprovalAuditVisibility,
  adminPersonalViewer,
  adminTaskRecordVisibility,
} from "@/lib/admin/personal-visibility";
import { messageOf, stateOf } from "@/lib/admin/probe";
import type { PlatformRoleName } from "@/lib/auth/platform-role-policy";
import { adminDb } from "@/lib/db/queries";
import { agentApproval } from "@/lib/db/schema";

/**
 * Real numbers for the admin command center.
 *
 * Rules this file keeps, because the owner checks them:
 *  - every value comes from the production database or a live probe, never a constant;
 *  - a read that fails is `unavailable` with its reason, never a zero;
 *  - a service with no credential in this environment is `not_connected`, not "down";
 *  - platform metrics are aggregates; personal approval details stay with their viewer.
 */

const QUERY_TIMEOUT_MS = 7000;
const PROBE_TIMEOUT_MS = 2500;
const SERIES_DAYS = 30;

export interface Trend {
  day: string;
  value: number;
}
export type KpiState = "ok" | "empty" | "unavailable";
export type ServiceState = "up" | "down" | "not_connected" | "unverified";

export interface Kpi {
  key: string;
  labelAr: string;
  labelEn: string;
  value: number | null;
  previous: number | null;
  deltaPct: number | null;
  state: KpiState;
  source: string;
  reason: string | null;
  series: Trend[];
}

export interface ServiceStatus {
  key: string;
  name: string;
  state: ServiceState;
  detail: string;
  latencyMs: number | null;
  scope: "production" | "shared";
}

export interface UsersBreakdown {
  total: number | null;
  real: number | null;
  guests: number | null;
  internal: number | null;
  newReal7d: number | null;
  active7d: number | null;
  plans: Array<{ plan: string; status: string; count: number }>;
  reason: string | null;
}

export interface ApprovalItem {
  id: string;
  status: string;
  reason: string | null;
  createdAt: string;
}

export interface AuditItem {
  id: string;
  action: string;
  target: string | null;
  outcome: string | null;
  actorUserId: string | null;
  createdAt: string;
}

export interface CommandCenter {
  generatedAt: string;
  role: PlatformRoleName;
  kpis: Kpi[];
  services: ServiceStatus[];
  users: UsersBreakdown;
  approvals: {
    pending: number | null;
    items: ApprovalItem[];
    reason: string | null;
  };
  audit: { items: AuditItem[]; reason: string | null };
  revenue: FinanceBlock;
  cost: FinanceBlock;
}

type Row = Record<string, unknown>;

function withTimeout<T>(
  run: () => Promise<T>,
  ms = QUERY_TIMEOUT_MS
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`read timed out after ${ms / 1000}s`)),
      ms
    );
    run().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function rows(query: ReturnType<typeof sql>): Promise<Row[]> {
  // Every read on this page passes the same ceiling: a cold load used to hand the pooler thirty
  // reads at once and the ones that passed six seconds were failed by the watchdog.
  return (
    (await withTimeout(() =>
      limited(() => adminDb().execute(query) as unknown as Promise<Row[]>)
    )) ?? []
  );
}

function num(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/** Real accounts exclude anonymous guest sessions and our own fixtures. */
// The owner's own addresses live in the environment, never in this public repository.
// ADMIN_INTERNAL_EMAILS is a comma-separated list; when unset, nothing extra is excluded.
const OWNER_EMAILS = (process.env.ADMIN_INTERNAL_EMAILS ?? "")
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter((value) => value.includes("@"));
const OWNER_ACCOUNTS =
  OWNER_EMAILS.length > 0
    ? sql`(${sql.join(
        OWNER_EMAILS.map((value) => sql`${value}`),
        sql`, `
      )})`
    : sql`('')`;

const REAL_USER = sql`"email" not like 'guest-%'
  and "email" not like '%@zooka-ai.com'
  and "email" not like '%+%@%'
  and lower("email") not in ${OWNER_ACCOUNTS}`;

const GUEST_USER = sql`"email" like 'guest-%'`;

const INTERNAL_USER = sql`"email" not like 'guest-%'
  and ("email" like '%@zooka-ai.com'
       or "email" like '%+%@%'
       or lower("email") in ${OWNER_ACCOUNTS})`;

interface SeriesResult {
  series: Trend[];
  reason: string | null;
}

function fillDays(map: Map<string, number>): Trend[] {
  const out: Trend[] = [];
  const today = new Date();
  for (let index = SERIES_DAYS - 1; index >= 0; index -= 1) {
    const date = new Date(
      Date.UTC(
        today.getUTCFullYear(),
        today.getUTCMonth(),
        today.getUTCDate() - index
      )
    );
    const key = date.toISOString().slice(0, 10);
    out.push({ day: key, value: map.get(key) ?? 0 });
  }
  return out;
}

/** One branch per series: same 30-day window, same daily bucket, one round trip. */
function seriesBranch(
  key: string,
  table: string,
  column: string,
  extra: ReturnType<typeof sql> | null
) {
  const columnRef = sql.raw(`"${column}"`);
  const where = extra ? sql` and ${extra}` : sql``;
  return sql`select ${key} as k, to_char(date_trunc('day', ${columnRef}), 'YYYY-MM-DD') as day, count(*)::int as value
    from ${sql.raw(`"${table}"`)}
    where ${columnRef} > now() - interval '${sql.raw(String(SERIES_DAYS))} days'${where}
    group by 2`;
}

const SERIES_SOURCES: {
  key: string;
  table: string;
  column: string;
  extra: ReturnType<typeof sql> | null;
}[] = [
  { key: "chats", table: "Chat", column: "createdAt", extra: null },
  { key: "messages", table: "Message_v2", column: "createdAt", extra: null },
  { key: "usage", table: "UsageEvent", column: "createdAt", extra: null },
  {
    key: "failures",
    table: "UsageEvent",
    column: "createdAt",
    extra: sql`"event" = 'chat_failed'`,
  },
  {
    key: "executions",
    table: "AgentExecution",
    column: "startedAt",
    extra: null,
  },
];

/**
 * All five 30-day series in one read.
 *
 * They were five reads, and on a cold page one of them regularly passed the six-second stall: the
 * chart then drew 0 while its own KPI showed the real count, because the count came from a different
 * read that had answered. One statement cannot disagree with itself.
 */
async function seriesAll(): Promise<Record<string, SeriesResult>> {
  try {
    const result = await rows(
      sql`${sql.join(
        SERIES_SOURCES.map((source) =>
          seriesBranch(source.key, source.table, source.column, source.extra)
        ),
        sql` union all `
      )}`
    );

    const maps = new Map<string, Map<string, number>>(
      SERIES_SOURCES.map((source) => [source.key, new Map<string, number>()])
    );
    for (const row of result) {
      const bucket = maps.get(text(row.k));
      if (bucket) {
        bucket.set(text(row.day), num(row.value));
      }
    }

    const out: Record<string, SeriesResult> = {};
    for (const source of SERIES_SOURCES) {
      out[source.key] = {
        series: fillDays(maps.get(source.key) ?? new Map()),
        reason: null,
      };
    }
    return out;
  } catch (error) {
    const reason = messageOf(error) ?? stateOf(error);
    const out: Record<string, SeriesResult> = {};
    for (const source of SERIES_SOURCES) {
      out[source.key] = { series: [], reason };
    }
    return out;
  }
}

function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) {
    return null;
  }
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

interface Window {
  current: number;
  previous: number;
}

const WINDOW_SOURCES: {
  key: string;
  table: string;
  extra: ReturnType<typeof sql> | null;
}[] = [
  { key: "chats", table: "Chat", extra: null },
  { key: "messages", table: "Message_v2", extra: null },
  { key: "usage", table: "UsageEvent", extra: null },
  { key: "failures", table: "UsageEvent", extra: sql`"event" = 'chat_failed'` },
];

/** Eight counts in one row: this window and the window before it, for four sources. */
async function windowsAll(): Promise<
  Record<string, { window: Window | null; reason: string | null }>
> {
  const counts = WINDOW_SOURCES.map((source) => {
    const columnRef = sql.raw(`"createdAt"`);
    const where = source.extra ? sql` and ${source.extra}` : sql``;
    return sql`(select count(*) from ${sql.raw(`"${source.table}"`)}
        where ${columnRef} > now() - interval '7 days'${where})::int as ${sql.raw(`"${source.key}_current"`)},
      (select count(*) from ${sql.raw(`"${source.table}"`)}
        where ${columnRef} <= now() - interval '7 days' and ${columnRef} > now() - interval '14 days'${where})::int as ${sql.raw(`"${source.key}_previous"`)}`;
  });

  try {
    const result = await rows(sql`select ${sql.join(counts, sql`, `)}`);
    const row = result[0] ?? {};
    const out: Record<
      string,
      { window: Window | null; reason: string | null }
    > = {};
    for (const source of WINDOW_SOURCES) {
      out[source.key] = {
        window: {
          current: num(row[`${source.key}_current`]),
          previous: num(row[`${source.key}_previous`]),
        },
        reason: null,
      };
    }
    return out;
  } catch (error) {
    const reason = messageOf(error) ?? stateOf(error);
    const out: Record<
      string,
      { window: Window | null; reason: string | null }
    > = {};
    for (const source of WINDOW_SOURCES) {
      out[source.key] = { window: null, reason };
    }
    return out;
  }
}

async function usersBreakdown(): Promise<UsersBreakdown> {
  const base: UsersBreakdown = {
    total: null,
    real: null,
    guests: null,
    internal: null,
    newReal7d: null,
    active7d: null,
    plans: [],
    reason: null,
  };

  const [counts, active, fresh, plans] = await Promise.allSettled([
    rows(sql`
      select count(*)::int as total,
             count(*) filter (where ${REAL_USER})::int as real,
             count(*) filter (where ${GUEST_USER})::int as guests,
             count(*) filter (where ${INTERNAL_USER})::int as internal
      from "User"`),
    rows(sql`
      select count(distinct "userId")::int as value from "UsageEvent"
      where "createdAt" > now() - interval '7 days'`),
    rows(sql`
      select count(*)::int as value from (
        select m."userId" from "OrganizationMember" m
        join "User" u on u."id" = m."userId"
        where ${REAL_USER}
        group by m."userId"
        having min(m."createdAt") > now() - interval '7 days'
      ) fresh`),
    rows(sql`
      select coalesce(plan, 'unknown') as plan, coalesce(status, 'unknown') as status, count(*)::int as count
      from "Subscription" group by 1, 2 order by 3 desc`),
  ]);

  if (counts.status === "fulfilled") {
    const row = counts.value[0] ?? {};
    base.total = num(row.total);
    base.real = num(row.real);
    base.guests = num(row.guests);
    base.internal = num(row.internal);
  } else {
    base.reason = messageOf(counts.reason) ?? stateOf(counts.reason);
  }
  if (active.status === "fulfilled") {
    base.active7d = num(active.value[0]?.value);
  }
  if (fresh.status === "fulfilled") {
    base.newReal7d = num(fresh.value[0]?.value);
  }
  if (plans.status === "fulfilled") {
    base.plans = plans.value.map((row) => ({
      plan: text(row.plan) || "unknown",
      status: text(row.status) || "unknown",
      count: num(row.count),
    }));
  }
  return base;
}

async function serviceProbes(): Promise<ServiceStatus[]> {
  async function timed(
    key: string,
    name: string,
    scope: ServiceStatus["scope"],
    run: () => Promise<{ state: ServiceState; detail: string }>
  ): Promise<ServiceStatus> {
    const at = Date.now();
    try {
      const result = await Promise.race([
        run(),
        new Promise<{ state: ServiceState; detail: string }>((resolve) =>
          setTimeout(
            () => resolve({ state: "down", detail: "no answer within 2.5s" }),
            PROBE_TIMEOUT_MS
          )
        ),
      ]);
      return {
        key,
        name,
        scope,
        state: result.state,
        detail: result.detail,
        latencyMs: Date.now() - at,
      };
    } catch (error) {
      return {
        key,
        name,
        scope,
        state: "down",
        detail: messageOf(error) ?? "probe failed",
        latencyMs: Date.now() - at,
      };
    }
  }

  async function http(
    url: string,
    headers: Record<string, string>
  ): Promise<{ state: ServiceState; detail: string }> {
    const response = await fetch(url, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return {
      state: response.ok ? "up" : "down",
      detail: `HTTP ${response.status}`,
    };
  }

  const githubToken =
    process.env.GITHUB_TOKEN ??
    process.env.GH_TOKEN ??
    process.env.WORKER_GITHUB_TOKEN;
  const vercelToken = process.env.VERCEL_TOKEN;
  const vercelTeam = process.env.VERCEL_TEAM_ID;
  const vercelProject =
    process.env.VERCEL_PROJECT_ID ?? process.env.VERCEL_PROJECT_NAME;
  const n8nKey = process.env.N8N_API_KEY;
  const n8nUrl = process.env.N8N_API_URL ?? process.env.N8N_BASE_URL;
  const anthropic = process.env.ANTHROPIC_API_KEY;

  /** The newest deployment per target, so "what is live" is a commit, not a colour. */
  async function vercelDeployments(): Promise<ServiceStatus[]> {
    const base = { scope: "production" as const, latencyMs: null };
    if (!vercelToken) {
      const detail = "لا يوجد VERCEL_TOKEN في بيئة الإنتاج";
      return [
        {
          ...base,
          key: "vercel_production",
          name: "Vercel · الإنتاج",
          state: "not_connected",
          detail,
        },
        {
          ...base,
          key: "vercel_preview",
          name: "Vercel · المعاينة",
          state: "not_connected",
          detail,
        },
      ];
    }

    const at = Date.now();
    const query = new URLSearchParams({ limit: "20" });
    if (vercelTeam) {
      query.set("teamId", vercelTeam);
    }
    if (vercelProject) {
      query.set("projectId", vercelProject);
    }

    try {
      const response = await fetch(
        `https://api.vercel.com/v6/deployments?${query.toString()}`,
        {
          headers: { Authorization: `Bearer ${vercelToken}` },
          cache: "no-store",
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        }
      );
      if (!response.ok) {
        const detail = `HTTP ${response.status}`;
        return [
          {
            ...base,
            key: "vercel_production",
            name: "Vercel · الإنتاج",
            state: "down",
            detail,
            latencyMs: Date.now() - at,
          },
          {
            ...base,
            key: "vercel_preview",
            name: "Vercel · المعاينة",
            state: "down",
            detail,
            latencyMs: Date.now() - at,
          },
        ];
      }
      const body = (await response.json()) as {
        deployments?: {
          url: string;
          state: string;
          target?: string;
          created: number;
          meta?: Record<string, string>;
        }[];
      };
      const list = body.deployments ?? [];

      return (["production", "preview"] as const).map((target) => {
        const newest = list.find(
          (item) => (item.target ?? "preview") === target
        );
        if (!newest) {
          return {
            ...base,
            key: `vercel_${target}`,
            name:
              target === "production"
                ? "Vercel · الإنتاج"
                : "Vercel · المعاينة",
            state: "unverified" as ServiceState,
            detail: "لا يوجد نشر لهذا الهدف في آخر 20 نشرًا",
            latencyMs: Date.now() - at,
          };
        }
        const sha = newest.meta?.githubCommitSha?.slice(0, 9) ?? "بلا التزام";
        const when = new Date(newest.created)
          .toISOString()
          .slice(0, 16)
          .replace("T", " ");
        return {
          ...base,
          key: `vercel_${target}`,
          name:
            target === "production" ? "Vercel · الإنتاج" : "Vercel · المعاينة",
          state: (newest.state === "READY"
            ? "up"
            : newest.state === "ERROR"
              ? "down"
              : "unverified") as ServiceState,
          detail: `${newest.state} · ${sha} · ${when} UTC`,
          latencyMs: Date.now() - at,
        };
      });
    } catch (error) {
      const detail = messageOf(error) ?? "vercel read failed";
      return [
        {
          ...base,
          key: "vercel_production",
          name: "Vercel · الإنتاج",
          state: "down",
          detail,
          latencyMs: Date.now() - at,
        },
        {
          ...base,
          key: "vercel_preview",
          name: "Vercel · المعاينة",
          state: "down",
          detail,
          latencyMs: Date.now() - at,
        },
      ];
    }
  }

  /** The commit main is on, so the deployed sha can be compared with the merged one. */
  async function githubStatus(): Promise<ServiceStatus> {
    const at = Date.now();
    const base = {
      key: "github",
      name: "GitHub · platform",
      scope: "shared" as const,
    };
    if (!githubToken) {
      return {
        ...base,
        state: "not_connected",
        detail: "لا يوجد GITHUB_TOKEN في بيئة الإنتاج",
        latencyMs: null,
      };
    }
    try {
      const response = await fetch(
        "https://api.github.com/repos/ZOOKA-AI/platform/commits/main",
        {
          headers: {
            Authorization: `Bearer ${githubToken}`,
            Accept: "application/vnd.github+json",
          },
          cache: "no-store",
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        }
      );
      if (!response.ok) {
        return {
          ...base,
          state: "down",
          detail: `HTTP ${response.status}`,
          latencyMs: Date.now() - at,
        };
      }
      const body = (await response.json()) as {
        sha?: string;
        commit?: { message?: string; committer?: { date?: string } };
      };
      const sha = body.sha?.slice(0, 9) ?? "بلا التزام";
      const message = (body.commit?.message ?? "").split("\n")[0].slice(0, 48);
      return {
        ...base,
        state: "up",
        detail: `main ${sha} · ${message}`,
        latencyMs: Date.now() - at,
      };
    } catch (error) {
      return {
        ...base,
        state: "down",
        detail: messageOf(error) ?? "github read failed",
        latencyMs: Date.now() - at,
      };
    }
  }

  const [database, github, vercelRows, n8n, neon] = await Promise.all([
    timed("database", "Supabase · قاعدة الإنتاج", "production", async () => {
      await rows(sql`select 1 as value`);
      return {
        state: "up" as ServiceState,
        detail: "select 1 عبر مجمّع الإنتاج",
      };
    }),
    githubStatus(),
    vercelDeployments(),
    timed("n8n", "n8n · المحرك", "shared", () =>
      n8nKey && n8nUrl
        ? http(`${n8nUrl.replace(/\/$/, "")}/healthz`, {
            "X-N8N-API-KEY": n8nKey,
          })
        : Promise.resolve({
            state: "not_connected" as ServiceState,
            detail: "لا يوجد N8N_API_KEY/N8N_API_URL في بيئة الإنتاج",
          })
    ),
    timed("neon", "Neon · Preview", "production", () =>
      Promise.resolve(
        process.env.DATABASE_URL_PREVIEW
          ? {
              state: "unverified" as ServiceState,
              detail: "المتغير موجود — الفحص الكامل من صفحة النشر",
            }
          : {
              state: "not_connected" as ServiceState,
              detail: "لا يوجد DATABASE_URL_PREVIEW في بيئة الإنتاج",
            }
      )
    ),
  ]);

  const claude: ServiceStatus = {
    key: "anthropic",
    name: "Claude · Anthropic",
    scope: "shared",
    state: anthropic ? "unverified" : "not_connected",
    detail: anthropic
      ? "المفتاح موجود — يُثبت بالنداء الفعلي من صفحة الوكلاء"
      : "لا يوجد ANTHROPIC_API_KEY في بيئة الإنتاج",
    latencyMs: null,
  };

  return [database, ...vercelRows, github, n8n, neon, claude];
}

async function approvals(
  viewer: AdminPersonalViewer | null
): Promise<CommandCenter["approvals"]> {
  try {
    const [count, list] = await Promise.all([
      rows(
        sql`select count(*)::int as value from "AgentApproval" where coalesce(status, '') = 'pending'`
      ),
      rows(sql`select "id"::text as id, coalesce("status", 'unknown') as status, "reason"::text as reason,
                      "createdAt"::text as created_at
               from "AgentApproval"
               where ${
                 viewer
                   ? sql`${agentApproval.organizationId} = ${viewer.organizationId} and ${adminTaskRecordVisibility(agentApproval.taskId, viewer.organizationId, viewer.userId)}`
                   : sql`false`
               }
               order by "createdAt" desc limit 5`),
    ]);
    return {
      pending: num(count[0]?.value),
      items: list.map((row) => ({
        id: text(row.id),
        status: text(row.status),
        reason: row.reason ? text(row.reason).slice(0, 120) : null,
        createdAt: text(row.created_at),
      })),
      reason: null,
    };
  } catch (error) {
    return {
      pending: null,
      items: [],
      reason: messageOf(error) ?? stateOf(error),
    };
  }
}

async function auditLog(
  viewer: AdminPersonalViewer | null
): Promise<CommandCenter["audit"]> {
  try {
    const list = await rows(sql`
      select "id"::text as id, coalesce("action", 'unknown') as action, "target"::text as target,
             coalesce("outcome", '') as outcome, "actorUserId"::text as actor, "createdAt"::text as created_at
      from "PlatformAuditLog"
      where ${adminApprovalAuditVisibility(viewer)}
      order by "createdAt" desc limit 8`);
    return {
      items: list.map((row) => ({
        id: text(row.id),
        action: text(row.action),
        target: row.target ? text(row.target).slice(0, 80) : null,
        outcome: text(row.outcome) || null,
        actorUserId: row.actorUserId ? text(row.actorUserId) : null,
        createdAt: text(row.created_at),
      })),
      reason: null,
    };
  } catch (error) {
    return { items: [], reason: messageOf(error) ?? stateOf(error) };
  }
}

export async function getCommandCenter(
  role: PlatformRoleName,
  viewer: AdminPersonalViewer | null = null
): Promise<CommandCenter> {
  const actor = adminPersonalViewer(viewer?.organizationId, viewer?.userId);
  // Four independent groups, each one read where it used to be several: the series and the windows
  // are two statements instead of nine, and everything passes the shared ceiling in `limited`.
  const [
    users,
    services,
    approvalBlock,
    audit,
    series,
    windows,
    revenue,
    cost,
  ] = await Promise.all([
    usersBreakdown(),
    serviceProbes(),
    approvals(actor),
    auditLog(actor),
    seriesAll(),
    windowsAll(),
    // Outside the database ceiling: these read Stripe and Vercel, not the pool.
    readRevenue(),
    readHostingCost(),
  ]);

  const chats = series.chats ?? { series: [], reason: "series unavailable" };
  const messages = series.messages ?? {
    series: [],
    reason: "series unavailable",
  };
  const usage = series.usage ?? { series: [], reason: "series unavailable" };
  const failures = series.failures ?? {
    series: [],
    reason: "series unavailable",
  };
  const executions = series.executions ?? {
    series: [],
    reason: "series unavailable",
  };

  function pair(key: string): {
    current: number | null;
    previous: number | null;
    reason: string | null;
  } {
    const entry = windows[key];
    if (!entry || !entry.window) {
      return {
        current: null,
        previous: null,
        reason: entry?.reason ?? "read failed",
      };
    }
    return {
      current: entry.window.current,
      previous: entry.window.previous,
      reason: null,
    };
  }

  const chatPair = pair("chats");
  const messagePair = pair("messages");
  const usagePair = pair("usage");
  const failurePair = pair("failures");

  function kpi(
    key: string,
    labelAr: string,
    labelEn: string,
    source: string,
    current: number | null,
    previous: number | null,
    series: SeriesResult,
    reason: string | null
  ): Kpi {
    const state: KpiState = reason
      ? "unavailable"
      : current && current > 0
        ? "ok"
        : "empty";
    return {
      key,
      labelAr,
      labelEn,
      value: reason ? null : current,
      previous: reason ? null : previous,
      deltaPct: reason ? null : delta(current, previous),
      state,
      source,
      reason: reason ?? series.reason,
      series: series.series,
    };
  }

  const executionTotal = executions.series.reduce(
    (sum, point) => sum + point.value,
    0
  );

  const kpis: Kpi[] = [
    kpi(
      "users_real",
      "المستخدمون المسجلون",
      "Registered users",
      "User minus guests and internal",
      users.real,
      null,
      { series: [], reason: null },
      users.reason
    ),
    kpi(
      "users_guests",
      "جلسات الضيوف",
      "Guest sessions",
      "User.email like guest-%",
      users.guests,
      null,
      { series: [], reason: null },
      users.reason
    ),
    kpi(
      "active_7d",
      "النشطون (7 أيام)",
      "Active (7 days)",
      "distinct UsageEvent.userId, 7 days",
      users.active7d,
      null,
      { series: [], reason: null },
      users.reason
    ),
    kpi(
      "chats",
      "المحادثات (7 أيام)",
      "Conversations (7 days)",
      "Chat.createdAt",
      chatPair.current,
      chatPair.previous,
      chats,
      chatPair.reason
    ),
    kpi(
      "messages",
      "الرسائل (7 أيام)",
      "Messages (7 days)",
      "Message_v2.createdAt",
      messagePair.current,
      messagePair.previous,
      messages,
      messagePair.reason
    ),
    kpi(
      "usage",
      "أحداث الاستخدام (7 أيام)",
      "Usage events (7 days)",
      "UsageEvent.createdAt",
      usagePair.current,
      usagePair.previous,
      usage,
      usagePair.reason
    ),
    kpi(
      "failures",
      "الأخطاء (7 أيام)",
      "Failures (7 days)",
      "UsageEvent.event = chat_failed",
      failurePair.current,
      failurePair.previous,
      failures,
      failurePair.reason
    ),
    kpi(
      "executions",
      "تنفيذات الوكلاء (30 يومًا)",
      "Agent executions (30 days)",
      "AgentExecution.startedAt",
      executions.reason ? null : executionTotal,
      null,
      executions,
      executions.reason
    ),
  ];

  return {
    generatedAt: new Date().toISOString(),
    role,
    kpis,
    services,
    users,
    approvals: approvalBlock,
    audit,
    revenue,
    cost,
  };
}
