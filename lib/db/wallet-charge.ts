import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";

/**
 * خصم ذرّي من محفظة التوكنز الموزونة. لا يُسمح بالخصم الذي يجعل الرصيد سالباً،
 * وهذا هو حدّ الاستخدام الذي يحمي الهامش.
 */

export interface ChargeResult {
  ok: boolean;
  remaining: number | null;
}

export async function chargeWallet({
  organizationId,
  weighted,
}: {
  organizationId: string;
  weighted: number;
}): Promise<ChargeResult> {
  if (!Number.isSafeInteger(weighted) || weighted < 0) {
    return { ok: false, remaining: null };
  }
  const rows = (await db.execute<{ weighted_remaining: string }>(sql`
    UPDATE token_wallets
    SET weighted_remaining = weighted_remaining - ${weighted}, updated_at = now()
    WHERE organization_id = ${organizationId} AND weighted_remaining >= ${weighted}
    RETURNING weighted_remaining
  `)) as unknown as { weighted_remaining: string }[];

  if (rows.length > 0) {
    return { ok: true, remaining: Number(rows[0].weighted_remaining) };
  }

  const current = (await db.execute<{ weighted_remaining: string }>(sql`
    SELECT weighted_remaining FROM token_wallets
    WHERE organization_id = ${organizationId} LIMIT 1
  `)) as unknown as { weighted_remaining: string }[];

  return {
    ok: false,
    remaining: current[0] ? Number(current[0].weighted_remaining) : null,
  };
}

/**
 * How many purchased credits one million weighted tokens cost, or null when not configured.
 *
 * The owner sets this from measured cost (CREDITS_PER_MILLION_WEIGHTED). While it is unset the
 * purchased credits are never touched and charging behaves exactly as before: an agent does not
 * pick a price.
 */
export function creditsRate(): number | null {
  const raw = process.env.CREDITS_PER_MILLION_WEIGHTED;
  if (!raw) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function creditsForWeighted(weighted: number, rate: number): number {
  return Math.max(1, Math.ceil((weighted * rate) / 1_000_000));
}

export type SpendResult =
  | { ok: true; source: "allowance"; remaining: number | null }
  | { ok: true; source: "credits"; credits: number; creditBalance: number }
  | { ok: false; remaining: number | null; creditBalance: number | null };

/**
 * Owner order 2026-12-03: the monthly allowance is spent first, then purchased credits.
 *
 * The two balances live in different tables and transactions, so a charge is taken whole from
 * one of them, never split: allowance if it covers the charge, otherwise purchased credits if the
 * rate is configured and they cover it. `key` makes the credits leg idempotent for a retried
 * request; without one a fresh key is used, as the allowance leg already behaves.
 */
export async function chargeAllowanceThenCredits({
  organizationId,
  weighted,
  key,
}: {
  organizationId: string;
  weighted: number;
  key?: string;
}): Promise<SpendResult> {
  if (!Number.isSafeInteger(weighted) || weighted < 0) {
    return { ok: false, remaining: null, creditBalance: null };
  }
  if (weighted === 0) {
    return { ok: true, source: "allowance", remaining: null };
  }
  const allowance = await chargeWallet({ organizationId, weighted });
  if (allowance.ok) {
    return { ok: true, source: "allowance", remaining: allowance.remaining };
  }
  const rate = creditsRate();
  if (rate === null) {
    return { ok: false, remaining: allowance.remaining, creditBalance: null };
  }
  const { spendCredits } = await import("@/lib/saas/credits");
  const credits = creditsForWeighted(weighted, rate);
  const spent = await spendCredits({
    organizationId,
    credits,
    key: key ?? `usage:${crypto.randomUUID()}`,
    reference: "allowance_exhausted",
  });
  if (spent.ok) {
    return {
      ok: true,
      source: "credits",
      credits,
      creditBalance: spent.balance,
    };
  }
  return {
    ok: false,
    remaining: allowance.remaining,
    creditBalance: spent.balance,
  };
}
