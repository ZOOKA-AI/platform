import { describe, expect, it } from "vitest";

import { asFiniteNumber, formatCount, formatPercent } from "@/lib/admin/format";

/**
 * The screen must never print "NaN".
 *
 * The dashboard's numbers arrive from four layers that disagree about types: drizzle mappers return
 * numbers, `sum()` comes back as a string, a failed read is null, and a bad one can be NaN. Each case
 * below is one of those shapes, and the answer is the same: a finite number or a dash.
 */
describe("admin number formatting", () => {
  it("prints a real count as a grouped number", () => {
    expect(formatCount(119, "en")).toBe("119");
    expect(formatCount(12_345, "en")).toBe("12,345");
  });

  it("accepts the string a driver returns for an aggregate", () => {
    expect(formatCount("24", "en")).toBe("24");
    expect(asFiniteNumber("24")).toBe(24);
  });

  it("never renders NaN, Infinity or an unparseable value", () => {
    expect(formatCount(Number.NaN)).toBe("—");
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatCount("not a number")).toBe("—");
    expect(formatCount(undefined)).toBe("—");
    expect(formatCount(null)).toBe("—");
    expect(formatCount({})).toBe("—");
    expect(formatCount("")).toBe("—");
  });

  it("keeps zero distinct from unknown", () => {
    expect(formatCount(0)).toBe("0");
    expect(asFiniteNumber(0)).toBe(0);
    expect(formatCount(null)).toBe("—");
  });

  it("formats a percentage without NaN", () => {
    expect(formatPercent(60.4)).toBe("60.4%");
    expect(formatPercent(-12)).toBe("12%");
    expect(formatPercent(Number.NaN)).toBe("—");
  });
});
