import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  ARTIFACT_GATEWAY_MODEL,
  GATEWAY_FALLBACK_MODEL,
} from "@/lib/ai/providers";
import { gatewayDeniedModelIds } from "@/lib/ai/routing/registry";

// createDocument/updateDocument used anthropic/claude-haiku-4.5, which the gateway refuses for
// this account, so every document creation failed while chat substituted and worked.
test("documents are never written by a model the gateway refuses", () => {
  expect(gatewayDeniedModelIds()).not.toContain(ARTIFACT_GATEWAY_MODEL);
  expect(gatewayDeniedModelIds()).not.toContain(GATEWAY_FALLBACK_MODEL);
});

// Owner-testing and launch accounts get Pro features from entitlements; the hourly cap must
// read the same source instead of the Stripe subscription alone.
test("the hourly chat cap follows the entitlement plan", () => {
  const route = readFileSync("app/(chat)/api/chat/route.ts", "utf8");
  expect(route).toMatch(
    /const hourlyPlan =\s*entitlements\.plan === "free"\s*\?\s*effectivePlan\s*:\s*entitlements\.plan;/
  );
  expect(route).toMatch(/hourlyPlan === "business"/);
});
