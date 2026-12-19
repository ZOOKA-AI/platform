/**
 * How many units of the monthly message quota one message on a model uses.
 *
 * Every message used to count as one, whatever it cost: a Claude Sonnet reply costs about six
 * times a GPT-4.1 Mini reply, so a plan priced for the default model could be drained by the
 * expensive ones. A message now uses units in proportion to the model's catalog price:
 *
 * - A model no dearer than the default (GPT-4.1 Mini) for the same prompt: 1 unit, as before.
 * - A dearer model: its estimated cost for this prompt, plus USAGE_MARGIN, divided by what one
 *   unit earns on the workspace's own plan (Pro $19 / 10,000; Business $49 / 100,000), rounded up.
 *
 * So for the dearer models, a paying workspace's quota covers their provider cost plus the margin
 * on its own plan. The prompt size is the request's own estimate (history included), never less
 * than a typical turn, so a long conversation on a dear model uses more units. Prices come from
 * registry.ts (the gateway catalog), not from a guess here.
 */

import { paidWorkspacePlans, workspacePlans } from "../saas/plans";
import { DEFAULT_CHAT_MODEL } from "./models";
import { costUsd } from "./routing/registry";

/** Margin over provider cost charged on models dearer than the default. */
export const USAGE_MARGIN = 0.3;

/** A typical chat turn: prompt with some history, and a medium answer. */
export const TYPICAL_INPUT_TOKENS = 2000;
export const TYPICAL_OUTPUT_TOKENS = 600;

/** The most a single message can use, so one request can never drain a plan by itself. */
export const MAX_MESSAGE_UNITS = 200;

/** USD one quota unit earns on the paid plan where it earns least (the safe default). */
export const UNIT_REVENUE_USD = Math.min(
  ...paidWorkspacePlans.map(
    (plan) => workspacePlans[plan].price / workspacePlans[plan].monthlyMessages
  )
);

/**
 * USD one unit earns on this workspace's plan. Each paid plan is charged at its own rate, so a
 * dear model covers its cost on the plan that uses it without overcharging the others. A free
 * workspace earns nothing per unit; it is charged at the Pro list rate (the price it would pay).
 */
export function unitRevenueFor(plan?: string): number {
  if (plan && (paidWorkspacePlans as readonly string[]).includes(plan)) {
    const paid = workspacePlans[plan as (typeof paidWorkspacePlans)[number]];
    return paid.price / paid.monthlyMessages;
  }
  return plan === undefined
    ? UNIT_REVENUE_USD
    : workspacePlans.pro.price / workspacePlans.pro.monthlyMessages;
}

export function messageUnits(
  modelId: string,
  inputTokens: number = TYPICAL_INPUT_TOKENS,
  plan?: string
): number {
  const prompt =
    Number.isSafeInteger(inputTokens) && inputTokens > TYPICAL_INPUT_TOKENS
      ? inputTokens
      : TYPICAL_INPUT_TOKENS;
  const cost = costUsd(modelId, prompt, TYPICAL_OUTPUT_TOKENS);
  const base = costUsd(DEFAULT_CHAT_MODEL, prompt, TYPICAL_OUTPUT_TOKENS);
  // A model without a catalog price is never offered by the router; if it is picked by id,
  // charge it the maximum rather than undercharging it.
  if (cost === null || base === null) {
    return MAX_MESSAGE_UNITS;
  }
  if (cost <= base) {
    return 1;
  }
  return Math.min(
    MAX_MESSAGE_UNITS,
    Math.max(1, Math.ceil((cost * (1 + USAGE_MARGIN)) / unitRevenueFor(plan)))
  );
}
