/**
 * How an admin number reaches the screen.
 *
 * The dashboard reads counts and sums from four different layers (drizzle mappers, raw SQL, the
 * driver's string-typed aggregates, and a JSON round trip). Any of them can hand a component
 * something that is not a finite number, and `Intl.NumberFormat` prints that as the literal text
 * "NaN", which reads like a data value. One formatter here decides once: a finite number is printed
 * as a number, and anything else becomes a dash so the card can show its own state instead.
 */
export function asFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A dash, never "NaN": the caller's state pill says why the number is missing. */
export function formatCount(value: unknown, lang: "ar" | "en" = "en"): string {
  const count = asFiniteNumber(value);
  if (count === null) {
    return "—";
  }
  return count.toLocaleString(lang === "ar" ? "ar-AE" : "en-US");
}

/** A percentage that cannot print NaN either; used by the trend and KPI headers. */
export function formatPercent(value: unknown): string {
  const pct = asFiniteNumber(value);
  if (pct === null) {
    return "—";
  }
  return `${Math.abs(pct)}%`;
}
