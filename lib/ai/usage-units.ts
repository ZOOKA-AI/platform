/**
 * How many units of the monthly message quota one message on a model uses.
 *
 * Every message used to count as one, whatever it cost: a Claude Sonnet reply costs about six
 * times a GPT-4.1 Mini reply, so a plan priced for the default model could be drained by the
 * expensive ones. A message now uses units in proportion to the model's catalog price:
 *
 * - The default model (GPT-4.1 Mini) and anything no dearer than it: 1 unit, as before.
 * - A dearer model: its estimated cost per message, plus USAGE_MARGIN, divided by what one
 *   unit earns on the Pro plan (price / monthly messages), rounded up.
 *
 * So a paying workspace's quota always covers the provider cost of what it consumes, with the
 * margin on top. Prices come from registry.ts (the gateway catalog), not from a guess here.
 */
import { DEFAULT_CHAT_MODEL } from "./models";
import { costUsd } from "./routing/registry";
import { workspacePlans } from "../saas/plans";

/** Margin over provider cost charged on models dearer than the default. */
export const USAGE_MARGIN = 0.3;

/** A typical chat turn: prompt with some history, and a medium answer. */
export const TYPICAL_INPUT_TOKENS = 2_000;
export const TYPICAL_OUTPUT_TOKENS = 600;

/** USD one quota unit earns on the Pro plan. */
export const UNIT_REVENUE_USD = workspacePlans.pro.price / workspacePlans.pro.monthlyMessages;

function typicalCost(modelId: string): number | null {
  return costUsd(modelId, TYPICAL_INPUT_TOKENS, TYPICAL_OUTPUT_TOKENS);
}

export function messageUnits(modelId: string): number {
  const cost = typicalCost(modelId);
  const base = typicalCost(DEFAULT_CHAT_MODEL);
  // A model without a catalog price is never offered by the router; if it is picked by id,
  // charge it like the dearest known model rather than undercharging it.
  if (cost === null || base === null) return MAX_MESSAGE_UNITS;
  if (cost <= base) return 1;
  return Math.min(MAX_MESSAGE_UNITS, Math.max(1, Math.ceil((cost * (1 + USAGE_MARGIN)) / UNIT_REVENUE_USD)));
}

/** Upper bound for an unpriced model; also the most a single message can use. */
export const MAX_MESSAGE_UNITS = 20;
