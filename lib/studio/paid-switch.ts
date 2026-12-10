import { paidGenerationDecision } from "../policy/owner-registry";

/**
 * The one switch that decides whether billable engines may run.
 *
 * It lives in its own module with no `server-only` marker because the engine ladder is read by the
 * studio UI as well as by the server, and both must agree on the same answer. Two flags with two
 * meanings is how a "disabled" provider gets selected anyway, so there is exactly one here and every
 * layer imports it.
 */

export type Env = Record<string, string | undefined>;

export const DEFAULT_SPEND_CAP_USD = 0.5;

/** Provider spend requires both owner policy approval and an explicit deployment opt-in. */
export function paidGenerationEnabled(env: Env = process.env): boolean {
  return (
    paidGenerationDecision() === "approved" &&
    (env.PAID_GENERATION_ENABLED === "true" ||
      env.STUDIO_ALLOW_PAID_PROVIDERS === "1")
  );
}

/** Only an absent limit uses the default. Explicit zero or invalid input closes spending. */
function configuredSpendCap(value: string | undefined): number {
  if (value === undefined) {
    return DEFAULT_SPEND_CAP_USD;
  }
  const cap = Number(value);
  return Number.isFinite(cap) && cap > 0 ? cap : 0;
}

export function spendCapUsd(env: Env = process.env): number {
  return configuredSpendCap(env.RUNCOMFY_MAX_SPEND_USD);
}

/**
 * Month-to-date video budget per workspace. Every video submit reserves its
 * estimate against this before the provider is called, so the per-request cap
 * above cannot be bypassed by sending many small jobs. Defaults to the same
 * conservative figure as the per-request cap; an operator raises it with
 * VIDEO_WORKSPACE_MONTHLY_CAP_USD. This never turns spending on by itself.
 */
export function videoMonthlyCapUsd(env: Env = process.env): number {
  return configuredSpendCap(env.VIDEO_WORKSPACE_MONTHLY_CAP_USD);
}
