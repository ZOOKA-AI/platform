/** Media reservations and spending approvals store USD to four decimal places. */
export function studioSpendUsd(value: number, direction: "up" | "down"): number {
  const nearest = Number(value.toFixed(4));
  if (direction === "up" && nearest < value) {
    return (Math.round(nearest * 10_000) + 1) / 10_000;
  }
  if (direction === "down" && nearest > value) {
    return (Math.round(nearest * 10_000) - 1) / 10_000;
  }
  return nearest;
}

/** Multiply exact ledger units as integers so e.g. three 0.10 USD outputs reserve 0.30 USD. */
export function studioQuoteUsd(unitPrice: number, quantity: number): number {
  const priceUnits = Math.round(unitPrice * 10_000);
  const totalUnits = priceUnits * quantity;
  if (priceUnits / 10_000 === unitPrice && Number.isSafeInteger(totalUnits)) {
    return totalUnits / 10_000;
  }
  return studioSpendUsd(unitPrice * quantity, "up");
}
