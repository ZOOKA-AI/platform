import { expect, test } from "vitest";
import { notionExpiryRequiresRefresh } from "@/lib/integrations/notion/token-lifetime";

const now = Date.parse("2026-12-10T00:00:00.000Z");
test.each([
  [null, false],
  [undefined, false],
  ["2026-12-10T00:00:01.000Z", false],
  ["2026-12-10T00:00:00.000Z", true],
  ["2026-12-09T23:59:59.000Z", true],
  ["not-a-date", true],
  ["", true],
  [42, true],
  [{}, true],
  ["invalid", true],
] as const)("classifies stored expiry %j", (value, expected) => {
  expect(notionExpiryRequiresRefresh(value, now)).toBe(expected);
});
test("invalid clock refuses explicit expiry", () => {
  expect(
    notionExpiryRequiresRefresh("2026-12-10T00:00:01.000Z", Number.NaN)
  ).toBe(true);
});
