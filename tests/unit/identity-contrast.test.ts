import assert from "node:assert/strict";
import { test } from "vitest";

import { color } from "@/lib/design/tokens";

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = (hex: string) => {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("body text on the reference surfaces meets WCAG AA (4.5:1)", () => {
  assert.ok(ratio(color.snow, color.navy) >= 4.5, "snow on navy");
  assert.ok(ratio(color.lavender, color.navy) >= 4.5, "lavender on navy");
  assert.ok(ratio(color.snow, color.navyDeep) >= 4.5, "snow on deep navy");
  assert.ok(ratio("#E8C766", color.navy) >= 4.5, "gold balance text on navy");
});

test("violet is an accent, not a paragraph colour: it only clears the large-text bar", () => {
  const r = ratio(color.violet, color.navy);
  assert.ok(
    r >= 3,
    `violet on navy is ${r.toFixed(2)}, below the 3:1 non-text bar`
  );
  assert.ok(r < 4.5, "if this ever passes 4.5, the accent rule can be relaxed");
});
