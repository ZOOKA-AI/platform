/**
 * ZOOKA Credits top-up packs (owner decision 2026-12-03, test values until costs are measured).
 *
 * 100 credits per USD; the packs and the rate are settings to be made editable from the admin
 * once the cost per credit is known. Credits are usage units for ZOOKA AI services only: not
 * money, not withdrawable, not transferable between users.
 */
export const CREDITS_PER_USD = 100;

export const CREDIT_PACKS = [
  { id: "mini", usd: 5 },
  { id: "basic", usd: 10 },
  { id: "plus", usd: 15 },
  { id: "boost", usd: 20 },
  { id: "power", usd: 30 },
  { id: "max", usd: 50 },
  { id: "ultra", usd: 100 },
] as const;

export type CreditPackId = (typeof CREDIT_PACKS)[number]["id"];

/** Bounds for a custom amount, when the checkout supports one. */
export const CUSTOM_TOPUP_USD = { min: 5, max: 500 } as const;

export function creditsForUsd(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) {
    return 0;
  }
  return Math.floor(usd * CREDITS_PER_USD);
}

export function findPack(id: string) {
  return CREDIT_PACKS.find((pack) => pack.id === id) ?? null;
}
