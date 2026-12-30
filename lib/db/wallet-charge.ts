import "server-only";

import { sql } from "drizzle-orm";
import { isUniqueViolation } from "@/lib/db/errors";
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
  return await debitAllowance(db, organizationId, weighted);
}

async function debitAllowance(
  executor: Pick<typeof db, "execute">,
  organizationId: string,
  weighted: number
): Promise<ChargeResult> {
  const rows = (await executor.execute<{ weighted_remaining: string }>(sql`
    UPDATE token_wallets
    SET weighted_remaining = weighted_remaining - ${weighted}, updated_at = now()
    WHERE organization_id = ${organizationId} AND weighted_remaining >= ${weighted}
    RETURNING weighted_remaining
  `)) as unknown as { weighted_remaining: string }[];

  if (rows.length > 0) {
    return { ok: true, remaining: Number(rows[0].weighted_remaining) };
  }

  const current = (await executor.execute<{ weighted_remaining: string }>(sql`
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
  | {
      ok: true;
      duplicate?: true;
      source: "allowance";
      remaining: number | null;
    }
  | {
      ok: true;
      duplicate?: true;
      source: "credits";
      credits: number;
      creditBalance: number;
    }
  | { ok: false; remaining: number | null; creditBalance: number | null };

interface UsageInput {
  prepareAllowance?: () => Promise<unknown>;
  organizationId: string;
  weighted: number;
  key: string;
}

const refused = { ok: false, remaining: null, creditBalance: null } as const;

// A retry must find the receipt before looking at today's wallet or rate.
// Keep both writes in the caller's tenant transaction, including on rollback.
// A zero-credit settlement closes usage paid entirely from the allowance.
// No private client data goes into the receipt.
async function chargeOnce({
  organizationId,
  weighted,
  key,
  prepareAllowance,
}: UsageInput): Promise<SpendResult> {
  if (!key.trim() || key.length > 200 || key.includes("\0")) {
    return refused;
  }
  return await db.transaction(async (tx): Promise<SpendResult> => {
    // Same lock order and namespaces as lib/saas/credits.ts.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(
      hashtextextended('credits:' || (${organizationId}::uuid)::text, 0))`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(
      hashtextextended('credit-key:' || ${key}, 0))`);
    const [receipt] = await tx.execute<{
      kind: string;
      credits: string;
      weighted: string;
      remaining: string;
    }>(sql`
      SELECT kind, credits, metadata->>'walletWeighted' AS weighted,
        metadata->>'walletRemaining' AS remaining
      FROM "CreditLedger"
      WHERE "organizationId" = ${organizationId} AND "idempotencyKey" = ${key}
    `);
    if (receipt) {
      if (Number(receipt.weighted) !== weighted) {
        return refused;
      }
      if (receipt.kind === "settle" && Number(receipt.credits) === 0) {
        return {
          ok: true,
          duplicate: true,
          source: "allowance",
          remaining: Number(receipt.remaining),
        };
      }
      if (receipt.kind === "spend" && Number(receipt.credits) < 0) {
        return {
          ok: true,
          duplicate: true,
          source: "credits",
          credits: -Number(receipt.credits),
          creditBalance: Number(receipt.remaining),
        };
      }
      return refused;
    }
    // The plan grant has its own idempotent transaction. Replays must
    // never initialize a subsequent month on an already-paid call.
    await prepareAllowance?.();
    const allowance = await debitAllowance(tx, organizationId, weighted);
    let credits = 0;
    let remaining = allowance.remaining;
    if (!allowance.ok) {
      const rate = creditsRate();
      if (rate === null) {
        return { ...refused, remaining };
      }
      credits = creditsForWeighted(weighted, rate);
      const [row] = await tx.execute<{ balance: string }>(sql`
        SELECT COALESCE(SUM(credits),0)::bigint AS balance
        FROM "CreditLedger" WHERE "organizationId" = ${organizationId}
      `);
      const balance = Number(row.balance);
      if (
        !Number.isSafeInteger(balance) ||
        !Number.isSafeInteger(credits) ||
        balance < credits
      ) {
        return { ok: false, remaining, creditBalance: balance };
      }
      remaining = balance - credits;
    }
    if (remaining === null || !Number.isSafeInteger(remaining)) {
      throw new Error("invalid_wallet_balance");
    }
    const metadata = JSON.stringify({
      walletWeighted: weighted,
      walletRemaining: remaining,
    });
    await tx.execute(sql`
      INSERT INTO "CreditLedger" ("organizationId", kind, credits, "idempotencyKey", reference, metadata)
      VALUES (${organizationId}, ${credits ? "spend" : "settle"}, ${-credits}, ${key},
        ${credits ? "allowance_exhausted" : "allowance_usage"}, ${metadata}::jsonb)
    `);
    return credits
      ? { ok: true, source: "credits", credits, creditBalance: remaining }
      : { ok: true, source: "allowance", remaining };
  });
}

/**
 * A keyed call records one durable decision across both payment sources.
 * Unkeyed callers retain their original per-call charging semantics.
 */
export async function chargeAllowanceThenCredits({
  organizationId,
  weighted,
  key,
  prepareAllowance,
}: {
  organizationId: string;
  weighted: number;
  key?: string;
  prepareAllowance?: () => Promise<unknown>;
}): Promise<SpendResult> {
  if (!Number.isSafeInteger(weighted) || weighted < 0) {
    return { ok: false, remaining: null, creditBalance: null };
  }
  if (weighted === 0) {
    return { ok: true, source: "allowance", remaining: null };
  }
  if (key !== undefined) {
    try {
      return await chargeOnce({
        organizationId,
        weighted,
        key,
        prepareAllowance,
      });
    } catch (error) {
      // The index is global but a tenant read only sees its own receipts.
      // A collision must roll back the transaction before we report refusal.
      if (isUniqueViolation(error, "CreditLedger_idempotencyKey_key")) {
        return refused;
      }
      throw error;
    }
  }
  await prepareAllowance?.();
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
    key: `usage:${crypto.randomUUID()}`,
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
