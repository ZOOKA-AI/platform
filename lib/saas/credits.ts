import postgres from "postgres";
import {
  assertDatabaseBinding,
  primaryDatabaseUrl,
} from "@/lib/db/connection-policy";

import { holdUntilIdle, poolLifecycleOptions } from "@/lib/db/pool-lifecycle";
import { postgresTlsOptions } from "@/lib/db/tls-options.mjs";

/**
 * ZOOKA Credits: credits a workspace buys, kept apart from the monthly plan allowance.
 *
 * Owner decisions (2026-12-03):
 *  - purchased credits never reset when the subscription renews (token_wallets does, by design);
 *  - the plan allowance is spent first, then these credits;
 *  - credits are granted only after the server has Stripe's confirmation, never from the browser;
 *  - no duplicate grant, no double charge, no negative balance.
 *
 * Every movement is one CreditLedger row with a UNIQUE idempotency key, written inside a
 * transaction that holds a per-workspace advisory lock, so concurrent spends cannot both pass
 * the balance check. The balance is the sum of the rows.
 */

export type CreditKind =
  "topup" | "spend" | "hold" | "release" | "settle" | "refund" | "adjust";

export type LedgerResult =
  | { ok: true; balance: number; duplicate: boolean; credits: number }
  | {
      ok: false;
      balance: number;
      reason:
        | "insufficient"
        | "invalid"
        | "unknown_hold"
        | "hold_closed"
        | "key_conflict";
    };

export type CreditSettlementResult =
  | (Extract<LedgerResult, { ok: true }> & { settledCredits?: number })
  | Extract<LedgerResult, { ok: false }>;

let client: ReturnType<typeof postgres> | null = null;

function sql() {
  holdUntilIdle();
  if (client) {
    return client;
  }
  const url = primaryDatabaseUrl();
  if (!url) {
    throw new Error("POSTGRES_URL is not configured");
  }
  client = postgres(url, {
    max: 1,
    prepare: false,
    ...poolLifecycleOptions(),
    ...postgresTlsOptions(url),
  });
  return client;
}

/** For tests: point the module at a disposable database. */
export function useCreditsDatabase(url: string) {
  client = postgres(assertDatabaseBinding(url, "main"), {
    max: 4,
    prepare: false,
    ...postgresTlsOptions(url),
  });
}

type Tx = postgres.TransactionSql;

function wholeCredits(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

async function lock(tx: Tx, organizationId: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended('credits:' || (${organizationId}::uuid)::text, 0))`;
}

async function balanceIn(tx: Tx, organizationId: string): Promise<number> {
  const rows = await tx`
    SELECT COALESCE(SUM("credits"), 0)::bigint AS balance
    FROM "CreditLedger" WHERE "organizationId" = ${organizationId}`;
  return Number(rows[0]?.balance ?? 0);
}

async function existing(tx: Tx, key: string) {
  // Provider keys are global. Serialize lookups and writes across workspaces as well.
  await tx`SELECT pg_advisory_xact_lock(hashtextextended('credit-key:' || ${key}, 0))`;
  const rows = await tx`
    SELECT "organizationId", "kind", "credits", "metadata" -> 'used' AS "settledCredits"
    FROM "CreditLedger" WHERE "idempotencyKey" = ${key} LIMIT 1`;
  return rows[0] as
    | {
        organizationId: string;
        kind: CreditKind;
        credits: string;
        settledCredits: unknown;
      }
    | undefined;
}

async function insert(
  tx: Tx,
  row: {
    organizationId: string;
    kind: CreditKind;
    credits: number;
    key: string;
    reference?: string | null;
    metadata?: Record<string, unknown>;
    createdBy?: string | null;
  }
) {
  await tx`
    INSERT INTO "CreditLedger"
      ("organizationId", "kind", "credits", "idempotencyKey", "reference", "metadata", "createdBy")
    VALUES
      (${row.organizationId}, ${row.kind}, ${row.credits}, ${row.key}, ${row.reference ?? null},
       ${tx.json((row.metadata ?? {}) as postgres.JSONValue)}, ${row.createdBy ?? null})`;
}

export async function creditBalance(organizationId: string): Promise<number> {
  const rows = await sql()`
    SELECT COALESCE(SUM("credits"), 0)::bigint AS balance
    FROM "CreditLedger" WHERE "organizationId" = ${organizationId}`;
  return Number(rows[0]?.balance ?? 0);
}

/**
 * Adds purchased credits. Call only from the server after Stripe has confirmed payment; the
 * key is derived from the Stripe object (e.g. `topup:<checkout session id>`), so a retried
 * webhook is a no-op.
 */
export async function grantCredits(input: {
  organizationId: string;
  credits: number;
  key: string;
  reference?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<LedgerResult> {
  if (!wholeCredits(input.credits) || !input.key) {
    return { ok: false, balance: 0, reason: "invalid" };
  }
  return sql().begin(async (tx) => {
    await lock(tx, input.organizationId);
    const seen = await existing(tx, input.key);
    if (seen) {
      const balance = await balanceIn(tx, input.organizationId);
      if (
        seen.organizationId !== input.organizationId.toLowerCase() ||
        seen.kind !== "topup" ||
        Number(seen.credits) !== input.credits
      ) {
        return { ok: false, balance, reason: "key_conflict" };
      }
      return { ok: true, balance, duplicate: true, credits: 0 };
    }
    await insert(tx, { ...input, kind: "topup" });
    return {
      ok: true,
      balance: await balanceIn(tx, input.organizationId),
      duplicate: false,
      credits: input.credits,
    };
  });
}

/** Takes credits for usage. Refused, with nothing written, when the balance is short. */
export async function spendCredits(input: {
  organizationId: string;
  credits: number;
  key: string;
  reference?: string | null;
}): Promise<LedgerResult> {
  if (!wholeCredits(input.credits) || !input.key) {
    return { ok: false, balance: 0, reason: "invalid" };
  }
  return sql().begin(async (tx) => {
    await lock(tx, input.organizationId);
    const balance = await balanceIn(tx, input.organizationId);
    const seen = await existing(tx, input.key);
    if (seen) {
      if (
        seen.organizationId !== input.organizationId.toLowerCase() ||
        seen.kind !== "spend" ||
        Number(seen.credits) !== -input.credits
      ) {
        return { ok: false, balance, reason: "key_conflict" };
      }
      return { ok: true, balance, duplicate: true, credits: 0 };
    }
    if (balance < input.credits) {
      return { ok: false, balance, reason: "insufficient" };
    }
    await insert(tx, { ...input, kind: "spend", credits: -input.credits });
    return {
      ok: true,
      balance: balance - input.credits,
      duplicate: false,
      credits: input.credits,
    };
  });
}

/** Reserves credits for a job whose final cost is not known yet (an agent run, a render). */
export async function holdCredits(input: {
  organizationId: string;
  credits: number;
  holdKey: string;
  reference?: string | null;
}): Promise<LedgerResult> {
  if (!wholeCredits(input.credits) || !input.holdKey) {
    return { ok: false, balance: 0, reason: "invalid" };
  }
  return sql().begin(async (tx) => {
    await lock(tx, input.organizationId);
    const balance = await balanceIn(tx, input.organizationId);
    const seen = await existing(tx, `hold:${input.holdKey}`);
    if (seen) {
      if (
        seen.organizationId !== input.organizationId.toLowerCase() ||
        seen.kind !== "hold" ||
        Number(seen.credits) !== -input.credits
      ) {
        return { ok: false, balance, reason: "key_conflict" };
      }
      return { ok: true, balance, duplicate: true, credits: 0 };
    }
    if (balance < input.credits) {
      return { ok: false, balance, reason: "insufficient" };
    }
    await insert(tx, {
      organizationId: input.organizationId,
      kind: "hold",
      credits: -input.credits,
      key: `hold:${input.holdKey}`,
      reference: input.reference,
    });
    return {
      ok: true,
      balance: balance - input.credits,
      duplicate: false,
      credits: input.credits,
    };
  });
}

/**
 * Closes a hold: `used` credits stay taken and the rest is released. `used = 0` releases all.
 * A hold closes once; a second close is a duplicate and changes nothing.
 */
export async function settleHold(input: {
  organizationId: string;
  holdKey: string;
  used: number;
}): Promise<CreditSettlementResult> {
  if (!Number.isSafeInteger(input.used) || input.used < 0) {
    return { ok: false, balance: 0, reason: "invalid" };
  }
  return sql().begin(async (tx) => {
    await lock(tx, input.organizationId);
    const balance = await balanceIn(tx, input.organizationId);
    const hold = await existing(tx, `hold:${input.holdKey}`);
    if (
      !hold ||
      hold.organizationId !== input.organizationId.toLowerCase() ||
      hold.kind !== "hold"
    ) {
      return { ok: false, balance, reason: "unknown_hold" };
    }
    const settled = await existing(tx, `settle:${input.holdKey}`);
    if (settled) {
      if (
        settled.organizationId !== input.organizationId.toLowerCase() ||
        settled.kind !== "settle"
      ) {
        return { ok: false, balance, reason: "key_conflict" };
      }
      const used = settled.settledCredits;
      const recordedCredits =
        typeof used === "number" &&
        Number.isSafeInteger(used) &&
        used >= 0 &&
        used <= -Number(hold.credits);
      return {
        ok: true,
        balance,
        duplicate: true,
        credits: 0,
        ...(recordedCredits ? { settledCredits: used } : {}),
      };
    }
    const held = -Number(hold.credits);
    const used = Math.min(input.used, held);
    const released = held - used;
    if (released > 0) {
      if (await existing(tx, `release:${input.holdKey}`)) {
        return { ok: false, balance, reason: "key_conflict" };
      }
      await insert(tx, {
        organizationId: input.organizationId,
        kind: "release",
        credits: released,
        key: `release:${input.holdKey}`,
        metadata: { held, used },
      });
    }
    // The close itself, recorded once whatever was used; its key makes a second settle a no-op.
    await insert(tx, {
      organizationId: input.organizationId,
      kind: "settle",
      credits: 0,
      key: `settle:${input.holdKey}`,
      metadata: { held, used },
    });
    return {
      ok: true,
      balance: balance + released,
      duplicate: false,
      credits: used,
    };
  });
}

/**
 * Takes back credits after a Stripe refund. Never below zero: credits already used stay used,
 * and the shortfall is reported so the admin can see it.
 */
export async function refundCredits(input: {
  organizationId: string;
  credits: number;
  key: string;
  reference?: string | null;
}): Promise<LedgerResult & { shortfall?: number }> {
  if (!wholeCredits(input.credits) || !input.key) {
    return { ok: false, balance: 0, reason: "invalid" };
  }
  return sql().begin(async (tx) => {
    await lock(tx, input.organizationId);
    const balance = await balanceIn(tx, input.organizationId);
    const seen = await existing(tx, input.key);
    if (seen) {
      if (
        seen.organizationId !== input.organizationId.toLowerCase() ||
        seen.kind !== "refund"
      ) {
        return { ok: false, balance, reason: "key_conflict" };
      }
      return { ok: true, balance, duplicate: true, credits: 0 };
    }
    const taken = Math.min(input.credits, Math.max(0, balance));
    const shortfall = input.credits - taken;
    // Written even when nothing is left to take (credits 0), so the refund is recorded once and a
    // later top-up is never clawed back by a retried refund event.
    await insert(tx, {
      organizationId: input.organizationId,
      kind: "refund",
      credits: -taken,
      key: input.key,
      reference: input.reference,
      metadata: { requested: input.credits, shortfall },
    });
    return {
      ok: true,
      balance: balance - taken,
      duplicate: false,
      credits: taken,
      shortfall,
    };
  });
}
