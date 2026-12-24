import "server-only";

import { getStripe } from "@/lib/saas/stripe";

/**
 * Revenue and hosting cost for the admin command center.
 *
 * Both come from the systems that actually hold the money, never from a constant:
 *  - revenue: paid Stripe invoices, last 30 days against the 30 before;
 *  - cost: Vercel's own billing charges (FOCUS records), last 7 days against the 7 before.
 * A source with no credential in this environment is `not_connected`, a failed read is
 * `unavailable` with its reason, and neither is ever shown as zero. Results are cached in
 * memory for an hour so a busy admin page does not page through billing APIs on every load.
 */

export type FinanceState = "ok" | "empty" | "unavailable" | "not_connected";

export interface FinanceBlock {
  state: FinanceState;
  reason: string | null;
  source?: string;
  currency?: string | null;
  current?: number | null;
  previous?: number | null;
  deltaPct?: number | null;
  window?: string;
  mode?: "live" | "test" | null;
  count?: number | null;
}

const CACHE_MS = 60 * 60 * 1000;
const READ_TIMEOUT_MS = 6000;
const DAY_MS = 24 * 60 * 60 * 1000;

const cache = new Map<string, { at: number; value: FinanceBlock }>();

async function cached(
  key: string,
  read: () => Promise<FinanceBlock>
): Promise<FinanceBlock> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return hit.value;
  }
  const value = await read();
  // Only a real answer is kept; a failure is retried on the next load.
  if (value.state === "ok" || value.state === "empty") {
    cache.set(key, { at: Date.now(), value });
  }
  return value;
}

function timeout<T>(run: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    run,
    new Promise<T>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              `${label} did not answer within ${READ_TIMEOUT_MS / 1000}s`
            )
          ),
        READ_TIMEOUT_MS
      )
    ),
  ]);
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 160);
}

export function percentChange(
  current: number,
  previous: number
): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

interface InvoiceLike {
  amount_paid: number;
  currency: string;
  created: number;
}

/** Sums paid invoices into the current and previous window, in major units of the main currency. */
export function summarizeInvoices(
  invoices: InvoiceLike[],
  now: number,
  windowDays: number
): {
  currency: string | null;
  current: number;
  previous: number;
  count: number;
} {
  const start = now - windowDays * DAY_MS;
  const before = start - windowDays * DAY_MS;
  const byCurrency = new Map<string, number>();
  for (const invoice of invoices) {
    byCurrency.set(
      invoice.currency,
      (byCurrency.get(invoice.currency) ?? 0) + 1
    );
  }
  const currency =
    [...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  let current = 0;
  let previous = 0;
  let count = 0;
  for (const invoice of invoices) {
    if (invoice.currency !== currency) {
      continue;
    }
    const at = invoice.created * 1000;
    if (at >= start && at < now) {
      current += invoice.amount_paid;
      count += 1;
    } else if (at >= before && at < start) {
      previous += invoice.amount_paid;
    }
  }
  return { currency, current: current / 100, previous: previous / 100, count };
}

export async function readRevenue(now = Date.now()): Promise<FinanceBlock> {
  const key = process.env.STRIPE_SECRET_KEY;
  const source = "Stripe · paid invoices";
  if (!key) {
    return {
      state: "not_connected",
      reason: "لا يوجد STRIPE_SECRET_KEY في بيئة الإنتاج",
      source,
    };
  }
  // The prefix says which Stripe account answered; the key itself is never read beyond it.
  const mode =
    key.startsWith("sk_live") || key.startsWith("rk_live") ? "live" : "test";

  return cached(`revenue:${mode}`, async () => {
    try {
      const windowDays = 30;
      const since = Math.floor((now - 2 * windowDays * DAY_MS) / 1000);
      const invoices = await timeout(
        getStripe()
          .invoices.list({
            status: "paid",
            created: { gte: since },
            limit: 100,
          })
          .autoPagingToArray({ limit: 2000 }),
        "Stripe"
      );
      const summary = summarizeInvoices(invoices, now, windowDays);
      return {
        state: summary.current > 0 ? "ok" : "empty",
        reason:
          mode === "test"
            ? "حساب Stripe التجريبي: هذه ليست إيرادات حقيقية"
            : null,
        source,
        currency: summary.currency ? summary.currency.toUpperCase() : null,
        current: summary.current,
        previous: summary.previous,
        deltaPct: percentChange(summary.current, summary.previous),
        window: "30d",
        mode,
        count: summary.count,
      };
    } catch (error) {
      return { state: "unavailable", reason: message(error), source, mode };
    }
  });
}

/**
 * Sums FOCUS billing records (one JSON object per line). Vercel's export uses the FOCUS column
 * names (`BilledCost`, `BillingCurrency`); camelCase is accepted too so a format change does not
 * silently read as zero.
 */
export function sumFocusRecords(body: string): {
  total: number;
  currency: string | null;
  records: number;
} {
  let total = 0;
  let currency: string | null = null;
  let records = 0;
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      continue;
    }
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const cost = Number(row.BilledCost ?? row.billedCost);
    if (!Number.isFinite(cost)) {
      continue;
    }
    total += cost;
    records += 1;
    currency ??= (row.BillingCurrency ?? row.billingCurrency ?? null) as
      | string
      | null;
  }
  return { total: Math.round(total * 100) / 100, currency, records };
}

export async function readHostingCost(now = Date.now()): Promise<FinanceBlock> {
  const token = process.env.VERCEL_TOKEN;
  const teamId = process.env.VERCEL_TEAM_ID;
  const source = "Vercel · billing charges";
  if (!token || !teamId) {
    return {
      state: "not_connected",
      reason: "لا يوجد VERCEL_TOKEN أو VERCEL_TEAM_ID في بيئة الإنتاج",
      source,
    };
  }

  return cached("cost:vercel", async () => {
    const day = (offset: number) =>
      new Date(
        Math.floor(now / DAY_MS) * DAY_MS - offset * DAY_MS
      ).toISOString();
    async function window(from: string, to: string) {
      const url = `https://api.vercel.com/v1/billing/charges?teamId=${encodeURIComponent(teamId as string)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
      const response = await timeout(
        fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
        "Vercel"
      );
      if (!response.ok) {
        throw new Error(`Vercel billing HTTP ${response.status}`);
      }
      return sumFocusRecords(await response.text());
    }
    try {
      const [current, previous] = await Promise.all([
        window(day(7), day(0)),
        window(day(14), day(7)),
      ]);
      return {
        state: current.records > 0 ? "ok" : "empty",
        reason: "Vercel فقط؛ Supabase وAI Gateway خارج هذا الرقم",
        source,
        currency: current.currency ?? "USD",
        current: current.total,
        previous: previous.total,
        deltaPct: percentChange(current.total, previous.total),
        window: "7d",
        mode: null,
        count: current.records,
      };
    } catch (error) {
      return { state: "unavailable", reason: message(error), source };
    }
  });
}
