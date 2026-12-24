import type { ComputerRunResult } from "@/lib/computer/runtime";
import { CREDITS_PER_USD } from "@/lib/saas/credit-packs";
import type { CreditSettlementResult } from "@/lib/saas/credits";

/**
 * ZOOKA Computer metering (owner order 2026-12-03 16:01).
 *
 * Two money paths, kept apart:
 *  1. Users pay. A run in a customer workspace holds the run's worst-case price in purchased
 *     credits before any VM is created, then settles to the measured price. No credits, no run:
 *     the owner never carries a customer's compute.
 *  2. Internal testing. Workspaces listed in COMPUTER_INTERNAL_ORG_IDS draw on the owner's test
 *     budget (COMPUTER_TEST_BUDGET_USD, default 50 USD a month (owner correction 16:07)). The worst case is reserved under
 *     a lock before the run; when the month's budget cannot cover it, the run is refused.
 *     The test budget is never a ceiling on paying users.
 *
 * Cost is an upper bound from the published Vercel Sandbox Pro rates (iad1), multiplied by a
 * regional safety factor: Active CPU is charged on wall-clock time (active CPU can only be less)
 * and provisioned memory has its one-minute minimum.
 * Source: https://vercel.com/docs/sandbox/pricing
 */
export const SANDBOX_RATES = {
  cpuUsdPerHour: 0.128,
  memoryUsdPerGbHour: 0.0212,
  creationUsd: 0.6 / 1_000_000,
  vcpus: 1,
  gbPerVcpu: 2,
  memoryMinimumMs: 60_000,
  regionFactor: 1.5,
} as const;

/** VM lifetime beyond the program: creation, file collection and stop. */
export const VM_OVERHEAD_MS = 30_000;

/** Failures that happen before or instead of compute the user asked for: the user pays nothing. */
const PLATFORM_FAILURES = new Set([
  "computer_disabled",
  "runtime_unavailable",
  "unsupported_language",
  "empty_code",
  "code_too_large",
  "too_many_input_files",
  "invalid_file_name",
  "input_too_large",
  "invalid_domain",
]);

export function computerCostUsd(wallMs: number): number {
  const ms = Math.max(0, wallMs);
  const hours = ms / 3_600_000;
  const memoryHours = Math.max(ms, SANDBOX_RATES.memoryMinimumMs) / 3_600_000;
  const cpu = SANDBOX_RATES.vcpus * hours * SANDBOX_RATES.cpuUsdPerHour;
  const memory =
    SANDBOX_RATES.vcpus *
    SANDBOX_RATES.gbPerVcpu *
    memoryHours *
    SANDBOX_RATES.memoryUsdPerGbHour;
  return (
    (cpu + memory + SANDBOX_RATES.creationUsd) * SANDBOX_RATES.regionFactor
  );
}

/** Integer micro-dollars, the unit the budget is stored in. Always rounded up. */
export function toMicroUsd(usd: number): number {
  return Math.ceil(usd * 1_000_000);
}

/** The platform's price multiplier over cost. At least 1: a run is never sold below cost. */
export function computerMarkup(raw = process.env.COMPUTER_MARKUP): number {
  const value = Number(raw ?? "3");
  return Number.isFinite(value) && value >= 1 ? value : 3;
}

/** Credits charged for a cost: cost × markup, at least one credit. */
export function creditsForCost(usd: number, markup = computerMarkup()): number {
  // Rounded to 1e-6 first so float noise (0.05 × 3 × 100 = 15.000000000000002) is not a credit.
  return Math.max(
    1,
    Math.ceil(Number((usd * markup * CREDITS_PER_USD).toFixed(6)))
  );
}

export function testBudgetMicroUsd(
  raw = process.env.COMPUTER_TEST_BUDGET_USD
): number {
  const value = Number(raw ?? "50");
  return Number.isFinite(value) && value >= 0
    ? toMicroUsd(value)
    : toMicroUsd(50);
}

/**
 * The one internal workspace that draws on the owner's test budget. The budget is a single
 * aggregate ceiling, and each workspace's usage rows are only visible inside its own tenant scope,
 * so exactly one workspace may hold it: the first id in COMPUTER_INTERNAL_ORG_IDS. Any further ids
 * are ignored (they run as customers), so two workspaces can never each spend the full budget.
 */
export function internalBudgetWorkspace(
  raw = process.env.COMPUTER_INTERNAL_ORG_IDS
): string | null {
  const first = (raw ?? "").split(",")[0]?.trim().toLowerCase();
  return first ? first : null;
}

export function isInternalWorkspace(
  organizationId: string,
  raw = process.env.COMPUTER_INTERNAL_ORG_IDS
): boolean {
  const internal = internalBudgetWorkspace(raw);
  return internal !== null && internal === organizationId.toLowerCase();
}

/** Wall time the run actually held a VM for, as an upper bound. */
export function measuredWallMs(
  result: ComputerRunResult,
  maxWallMs: number
): number {
  if (!result.ok && result.error === "timeout") {
    return maxWallMs;
  }
  return Math.min(maxWallMs, result.durationMs + VM_OVERHEAD_MS);
}

/** Whether the user should pay for this result (platform failures are free). */
export function billable(result: ComputerRunResult): boolean {
  return result.ok || !PLATFORM_FAILURES.has(result.error);
}

export type BudgetReservation =
  | { ok: true; reservationId: string; usedMicroUsd: number }
  | { ok: false; usedMicroUsd: number };

export interface MeteringDeps {
  holdCredits(input: {
    organizationId: string;
    credits: number;
    holdKey: string;
    reference?: string | null;
  }): Promise<
    | { ok: true; balance: number; duplicate?: boolean }
    | { ok: false; balance: number; reason: string }
  >;
  settleHold(input: {
    organizationId: string;
    holdKey: string;
    used: number;
  }): Promise<CreditSettlementResult>;
  reserveBudget(input: {
    organizationId: string;
    userId: string;
    microUsd: number;
    budgetMicroUsd: number;
  }): Promise<BudgetReservation>;
  closeBudget(input: {
    organizationId: string;
    reservationId: string;
    microUsd: number;
  }): Promise<void>;
  recordCost(input: {
    organizationId: string;
    userId: string;
    microUsd: number;
    credits: number;
  }): Promise<void>;
}

type MeteredBilling =
  | { mode: "internal"; status: "internal_budget"; credits: 0; costUsd: number }
  | { mode: "credits"; status: "settled"; credits: number; costUsd: number }
  | {
      mode: "credits";
      status: "already_settled";
      credits: number | null;
      costUsd: number;
    }
  | {
      mode: "credits";
      status: "unconfirmed";
      credits: null;
      costUsd: number;
      reservation: {
        reference: string;
        originalCredits: number;
        requestedCredits: number;
      };
    };

export type MeteredOutcome =
  | { ok: true; result: ComputerRunResult; billing: MeteredBilling }
  | {
      ok: false;
      error:
        | "insufficient_credits"
        | "computer_budget_exhausted"
        | "billing_unavailable"
        | "duplicate_run";
      neededCredits?: number;
      balance?: number;
      billingReference?: string;
    };

const SETTLEMENT_RETRY_CODES = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECT_TIMEOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "40001",
  "40003",
  "40P01",
  "55P03",
  "57P01",
  "57P02",
  "57P03",
]);

async function settleComputerHold(
  settleHold: MeteringDeps["settleHold"],
  input: Parameters<MeteringDeps["settleHold"]>[0]
): Promise<CreditSettlementResult | null> {
  try {
    return await settleHold(input);
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error ? error.code : null;
    if (
      typeof code !== "string" ||
      !(SETTLEMENT_RETRY_CODES.has(code) || /^08[A-Z0-9]{3}$/.test(code))
    ) {
      return null;
    }
  }

  // A lost transaction reply can leave a completed close. Retrying the same hold is safe.
  try {
    return await settleHold(input);
  } catch {
    return null;
  }
}

/**
 * Runs `run` only after the money is secured, then settles to the measured cost.
 * `key` is stable for one tool call, so a retried call never holds or charges twice.
 */
export async function runMetered(
  input: {
    organizationId: string;
    userId: string;
    key: string;
    timeoutMs: number;
  },
  run: () => Promise<ComputerRunResult>,
  deps: MeteringDeps,
  options: { internal?: boolean; budgetMicroUsd?: number; markup?: number } = {}
): Promise<MeteredOutcome> {
  const maxWallMs = input.timeoutMs + VM_OVERHEAD_MS;
  const maxCostUsd = computerCostUsd(maxWallMs);
  const markup = options.markup ?? computerMarkup();
  const internal =
    options.internal ?? isInternalWorkspace(input.organizationId);

  if (internal) {
    const reservation = await deps.reserveBudget({
      organizationId: input.organizationId,
      userId: input.userId,
      microUsd: toMicroUsd(maxCostUsd),
      budgetMicroUsd: options.budgetMicroUsd ?? testBudgetMicroUsd(),
    });
    if (!reservation.ok) {
      return { ok: false, error: "computer_budget_exhausted" };
    }
    let result: ComputerRunResult | null = null;
    try {
      result = await run();
      return {
        ok: true,
        result,
        billing: {
          mode: "internal",
          status: "internal_budget",
          credits: 0,
          costUsd: computerCostUsd(measuredWallMs(result, maxWallMs)),
        },
      };
    } finally {
      // Real compute is recorded even when the program failed; an unknown outcome keeps the worst case.
      const microUsd = result
        ? result.durationMs > 0
          ? toMicroUsd(computerCostUsd(measuredWallMs(result, maxWallMs)))
          : 0
        : toMicroUsd(maxCostUsd);
      await deps.closeBudget({
        organizationId: input.organizationId,
        reservationId: reservation.reservationId,
        microUsd,
      });
    }
  }

  const holdKey = `computer:${input.key}`;
  const maxCredits = creditsForCost(maxCostUsd, markup);
  let held: Awaited<ReturnType<MeteringDeps["holdCredits"]>>;
  try {
    held = await deps.holdCredits({
      organizationId: input.organizationId,
      credits: maxCredits,
      holdKey,
      reference: "zooka-computer",
    });
  } catch {
    return {
      ok: false,
      error: "billing_unavailable",
      billingReference: holdKey,
    };
  }
  if (!held.ok) {
    return held.reason === "insufficient"
      ? {
          ok: false,
          error: "insufficient_credits",
          neededCredits: maxCredits,
          balance: held.balance,
        }
      : { ok: false, error: "billing_unavailable" };
  }
  if (held.duplicate) {
    // This tool call already ran (or is running) under this key: never run or charge it twice.
    return { ok: false, error: "duplicate_run", billingReference: holdKey };
  }

  let result: ComputerRunResult | null = null;
  let costUsd = maxCostUsd;
  let used = maxCredits;
  let settlement: CreditSettlementResult | null = null;
  try {
    result = await run();
    costUsd = computerCostUsd(measuredWallMs(result, maxWallMs));
    used = billable(result)
      ? Math.min(maxCredits, creditsForCost(costUsd, markup))
      : 0;
  } finally {
    // An exception from the runner leaves the outcome unknown: the hold settles at the worst case
    // rather than giving away compute that may have run. Settling is idempotent by key.
    settlement = await settleComputerHold(deps.settleHold, {
      organizationId: input.organizationId,
      holdKey,
      used,
    });
    if (!settlement?.ok) {
      console.warn(
        JSON.stringify({
          event: "computer_settlement_unconfirmed",
          billingReference: /^[A-Za-z0-9:_-]{1,128}$/.test(holdKey)
            ? holdKey
            : null,
          originalCredits: maxCredits,
          requestedCredits: used,
        })
      );
    }
    if (result && result.durationMs > 0) {
      await deps
        .recordCost({
          organizationId: input.organizationId,
          userId: input.userId,
          microUsd: toMicroUsd(
            computerCostUsd(measuredWallMs(result, maxWallMs))
          ),
          credits: used,
        })
        .catch(() => undefined);
    }
  }

  const billing = { mode: "credits", costUsd } as const;
  if (!settlement?.ok) {
    return {
      ok: true,
      result,
      billing: {
        ...billing,
        status: "unconfirmed",
        credits: null,
        reservation: {
          reference: holdKey,
          originalCredits: maxCredits,
          requestedCredits: used,
        },
      },
    };
  }
  if (settlement.duplicate) {
    // A duplicate close reports zero new credits. Read the prior charge only from its ledger record.
    return {
      ok: true,
      result,
      billing: {
        ...billing,
        status: "already_settled",
        credits: settlement.settledCredits ?? null,
      },
    };
  }
  return {
    ok: true,
    result,
    billing: { ...billing, status: "settled", credits: settlement.credits },
  };
}
