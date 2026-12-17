import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

/**
 * The auth shell must reserve the height of the form while it streams.
 *
 * Measured on production before the fix: /login had CLS 0.467 against a 0.1
 * budget, one shift at 880 ms. Attribution showed the FOOTER moving 809 px: the
 * shell (and the footer inside it) streamed first with main at height 0, then
 * the form arrived and pushed the footer down. The Suspense fallback was an
 * empty div, which reserves nothing.
 */
const layout = readFileSync(
  join(process.cwd(), "app/(auth)/layout.tsx"),
  "utf8"
);

test("the auth fallback reserves a viewport height instead of nothing", () => {
  const fallback = layout.match(/fallback=\{(<div[^}]*?)\}/);
  assert.ok(fallback, "the auth layout must declare a Suspense fallback");
  assert.match(
    fallback[1],
    /min-h-\[100svh\]/,
    "the fallback must reserve the height the form will occupy"
  );
});

test("the fallback is not an empty div again", () => {
  assert.ok(
    !/<div dir="rtl" \/>/.test(layout),
    "an empty fallback is what caused the 0.467 shift"
  );
});
