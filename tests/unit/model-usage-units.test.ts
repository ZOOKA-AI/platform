import { afterEach, describe, expect, it } from "vitest";
import { chatModels, DEFAULT_CHAT_MODEL, normalizeModelId } from "@/lib/ai/models";
import {
  gatewayCreditActive,
  gatewayCreditState,
  markGatewayCreditRefused,
  refreshGatewayCredit,
  resetGatewayCredit,
} from "@/lib/ai/routing/gateway-credit";
import { costUsd, gatewayDeniedModelIds, registryModel } from "@/lib/ai/routing/registry";
import {
  MAX_MESSAGE_UNITS,
  messageUnits,
  TYPICAL_INPUT_TOKENS,
  TYPICAL_OUTPUT_TOKENS,
  UNIT_REVENUE_USD,
  USAGE_MARGIN,
} from "@/lib/ai/usage-units";

afterEach(() => resetGatewayCredit());

describe("message units follow model cost", () => {
  it("keeps the default and cheaper models at one unit, as before", () => {
    expect(messageUnits(DEFAULT_CHAT_MODEL)).toBe(1);
    for (const id of ["google/gemini-2.5-flash-lite", "openai/gpt-5-mini", "groq/gpt-oss-120b", "groq/gpt-oss-20b", "anthropic/claude-haiku-5.5"]) {
      expect(messageUnits(id), id).toBe(1);
    }
  });

  it("charges dearer models enough units to cover provider cost plus the margin", () => {
    expect(messageUnits("google/gemini-3.1-pro-preview")).toBe(8);
    expect(messageUnits("anthropic/claude-sonnet-5.5")).toBe(7);
    expect(messageUnits("spacexai/grok-4.20-reasoning")).toBe(3);
    for (const model of chatModels) {
      const units = messageUnits(model.id);
      const cost = costUsd(model.id, TYPICAL_INPUT_TOKENS, TYPICAL_OUTPUT_TOKENS);
      expect(cost, model.id).not.toBeNull();
      expect(Number.isSafeInteger(units) && units >= 1 && units <= MAX_MESSAGE_UNITS, model.id).toBe(true);
      if (units > 1) expect(units * UNIT_REVENUE_USD).toBeGreaterThanOrEqual((cost as number) * (1 + USAGE_MARGIN));
    }
  });

  it("charges an unpriced id the maximum instead of undercharging it", () => {
    expect(messageUnits("unknown/model")).toBe(MAX_MESSAGE_UNITS);
  });
});

describe("every selectable model is priced, servable by design and aliased from its old id", () => {
  it("has a registry price and a declared gateway access", () => {
    for (const model of chatModels) {
      const entry = registryModel(model.id);
      expect(entry?.listed, model.id).toBe(true);
      expect(["verified", "credit"]).toContain(entry?.gatewayAccess);
    }
  });

  it("reads each retired id as its replacement", () => {
    expect(normalizeModelId("anthropic/claude-haiku-4.5")).toBe("anthropic/claude-haiku-5.5");
    expect(normalizeModelId("google/gemini-3-pro-preview")).toBe("google/gemini-3.1-pro-preview");
    expect(normalizeModelId("openai/gpt-4.1-mini")).toBe("openai/gpt-4.1-mini");
    expect(normalizeModelId("route:auto")).toBe("route:auto");
    expect(normalizeModelId("constructor")).toBe("constructor");
  });
});

describe("gateway credit is computed from a real answer, never declared", () => {
  it("is unknown and closed until a probe runs", async () => {
    expect(gatewayCreditState()).toBe("unknown");
    expect(gatewayCreditActive()).toBe(false);
    expect(await refreshGatewayCredit(null)).toBe("unknown");
    expect(gatewayDeniedModelIds().length).toBeGreaterThan(0);
  });

  it("stays closed on a free-tier refusal or a network failure, and opens on an answer", async () => {
    expect(await refreshGatewayCredit(async () => {
      throw new Error("Free tier users do not have access to this model. Buy AI Gateway Credit");
    })).toBe("free_tier");
    expect(gatewayCreditActive()).toBe(false);
    resetGatewayCredit();
    expect(await refreshGatewayCredit(async () => {
      throw new Error("ECONNRESET");
    })).toBe("unknown");
    expect(gatewayCreditActive()).toBe(false);
    resetGatewayCredit();
    expect(await refreshGatewayCredit(async () => undefined)).toBe("active");
    expect(gatewayDeniedModelIds()).toEqual([]);
  });

  it("caches the answer and probes once for concurrent callers", async () => {
    let calls = 0;
    const probe = async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await Promise.all([refreshGatewayCredit(probe), refreshGatewayCredit(probe), refreshGatewayCredit(probe)]);
    await refreshGatewayCredit(probe);
    expect(calls).toBe(1);
    expect(gatewayCreditActive(Date.now() + 31 * 60_000)).toBe(false);
  });

  it("closes every credit model at once when one is refused at request time", async () => {
    await refreshGatewayCredit(async () => undefined);
    markGatewayCreditRefused();
    expect(gatewayCreditActive()).toBe(false);
    expect(gatewayDeniedModelIds()).toContain("anthropic/claude-sonnet-5.5");
  });
});
