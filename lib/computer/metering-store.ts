import "server-only";

import { and, eq, gte, sql, sum } from "drizzle-orm";
import type { BudgetReservation, MeteringDeps } from "@/lib/computer/metering";
import { db } from "@/lib/db/queries";
import { usageEvent } from "@/lib/db/schema";
import { holdCredits, settleHold } from "@/lib/saas/credits";

/** Owner test budget draws, in micro-dollars (internal workspaces only). */
export const COMPUTER_BUDGET_EVENT = "computer_budget_microusd";
/** Measured cost of a customer run, in micro-dollars, for the owner's cost and revenue view. */
export const COMPUTER_COST_EVENT = "computer_cost_microusd";

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Reserve the worst-case cost against this month's test budget: lock, sum, insert in one
 * transaction (the reservation pattern), so concurrent runs cannot overspend together.
 */
export async function reserveComputerBudget(input: {
  organizationId: string;
  userId: string;
  microUsd: number;
  budgetMicroUsd: number;
}): Promise<BudgetReservation> {
  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('computer-budget:internal'))`
    );
    const [row] = await tx
      .select({ used: sum(usageEvent.quantity) })
      .from(usageEvent)
      .where(
        and(
          eq(usageEvent.organizationId, input.organizationId),
          eq(usageEvent.event, COMPUTER_BUDGET_EVENT),
          gte(usageEvent.createdAt, monthStart())
        )
      );
    const used = Number(row?.used ?? 0);
    if (!(input.microUsd > 0) || used + input.microUsd > input.budgetMicroUsd) {
      return { ok: false as const, usedMicroUsd: used };
    }
    const [inserted] = await tx
      .insert(usageEvent)
      .values({
        organizationId: input.organizationId,
        userId: input.userId,
        event: COMPUTER_BUDGET_EVENT,
        quantity: input.microUsd,
      })
      .returning({ id: usageEvent.id });
    if (!inserted?.id) {
      throw new Error("computer budget reservation returned no id");
    }
    return {
      ok: true as const,
      reservationId: inserted.id,
      usedMicroUsd: used,
    };
  });
}

/** Settle a reservation to the measured cost. It never grows past what was reserved. */
export async function closeComputerBudget(input: {
  organizationId: string;
  reservationId: string;
  microUsd: number;
}): Promise<void> {
  await db
    .update(usageEvent)
    .set({
      quantity: sql`least(${usageEvent.quantity}, ${Math.max(0, Math.ceil(input.microUsd))})`,
    })
    .where(
      and(
        eq(usageEvent.id, input.reservationId),
        eq(usageEvent.organizationId, input.organizationId),
        eq(usageEvent.event, COMPUTER_BUDGET_EVENT)
      )
    );
}

export async function recordComputerCost(input: {
  organizationId: string;
  userId: string;
  microUsd: number;
}): Promise<void> {
  await db.insert(usageEvent).values({
    organizationId: input.organizationId,
    userId: input.userId,
    event: COMPUTER_COST_EVENT,
    quantity: Math.max(0, Math.ceil(input.microUsd)),
  });
}

export function computerMeteringDeps(
  inTenant: <T>(work: () => Promise<T>) => Promise<T>
): MeteringDeps {
  return {
    holdCredits,
    settleHold,
    reserveBudget: (input) => inTenant(() => reserveComputerBudget(input)),
    closeBudget: (input) => inTenant(() => closeComputerBudget(input)),
    recordCost: (input) => inTenant(() => recordComputerCost(input)),
  };
}
