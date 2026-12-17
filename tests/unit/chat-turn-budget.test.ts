import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

/**
 * The chat turn budget and the in-route timeout must stay coherent.
 *
 * Regression this pins: the route ran with maxDuration = 60 s while the timer was
 * 55 s, so every agent turn longer than a minute was killed by the platform
 * before the graceful "say continue" message could be written. The user got a
 * disconnected stream and a retry button with no explanation.
 */
const source = readFileSync(
  join(process.cwd(), "app/(chat)/api/chat/route.ts"),
  "utf8"
);

const numberFrom = (pattern: RegExp, what: string): number => {
  const m = source.match(pattern);
  if (!m) {
    throw new Error(`${what} not found in the chat route`);
  }
  return Number(m[1].replace(/_/g, ""));
};

test("the route budget stays inside what Vercel Pro allows", () => {
  const maxDuration = numberFrom(
    /export const maxDuration = (\d+);/,
    "maxDuration"
  );
  assert.ok(
    maxDuration > 0 && maxDuration <= 300,
    `maxDuration ${maxDuration} exceeds the Pro ceiling of 300 s`
  );
});

test("the turn timer fires strictly inside the route budget, with room to explain", () => {
  const maxDuration = numberFrom(
    /export const maxDuration = (\d+);/,
    "maxDuration"
  );
  const timeout = numberFrom(
    /const RESPONSE_TIMEOUT_MS = ([\d_]+);/,
    "RESPONSE_TIMEOUT_MS"
  );
  const seconds = timeout / 1000;
  assert.ok(
    seconds < maxDuration,
    `timer ${seconds}s must fire before the ${maxDuration}s budget`
  );
  assert.ok(
    maxDuration - seconds >= 5,
    `only ${(maxDuration - seconds).toFixed(0)}s left after the timer; the graceful message needs at least 5s`
  );
});

test("a whole agent turn fits, not just a single model hop", () => {
  const timeout = numberFrom(
    /const RESPONSE_TIMEOUT_MS = ([\d_]+);/,
    "RESPONSE_TIMEOUT_MS"
  );
  assert.ok(
    timeout >= 180_000,
    `timer ${timeout / 1000}s is too short for a multi-step agent turn`
  );
});
