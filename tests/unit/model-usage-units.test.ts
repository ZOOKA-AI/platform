import { afterEach, describe, expect, it } from "vitest";
import {
  chatModels,
  DEFAULT_CHAT_MODEL,
  normalizeModelId,
} from "@/lib/ai/models";
import {
  gatewayCreditActive,
  gatewayCreditState,
  markGatewayCreditRefused,
  refreshGatewayCredit,
  refreshGatewayCreditWithin,
  resetGatewayCredit,
} from "@/lib/ai/routing/gateway-credit";
import {
  costUsd,
  gatewayDeniedModelIds,
  QWEN_GATEWAY_MODEL_ID,
  registryModel,
} from "@/lib/ai/routing/registry";
import {
  MAX_MESSAGE_UNITS,
  messageUnits,
  TYPICAL_INPUT_TOKENS,
  TYPICAL_OUTPUT_TOKENS,
  UNIT_REVENUE_USD,
  USAGE_MARGIN,
  unitRevenueFor,
} from "@/lib/ai/usage-units";

afterEach(() => resetGatewayCredit());

describe("message units follow model cost", () => {
  it("keeps the default and cheaper models at one unit, as before", () => {
    expect(messageUnits(DEFAULT_CHAT_MODEL)).toBe(1);
    for (const id of [
      "google/gemini-2.5-flash-lite",
      "openai/gpt-6-luna",
      "groq/gpt-oss-120b",
      "groq/gpt-oss-20b",
      "anthropic/claude-haiku-5.5",
    ]) {
      expect(messageUnits(id), id).toBe(1);
    }
  });

  it("charges dearer models enough units to cover provider cost plus the margin", () => {
    // Priced on the plan where a unit earns least (Business: $49 / 100,000 = $0.00049).
    expect(UNIT_REVENUE_USD).toBeCloseTo(0.000_49, 8);
    expect(messageUnits("openai/gpt-6.1-terra")).toBe(14);
    expect(messageUnits("openai/gpt-6.2-sol")).toBe(27);
    expect(messageUnits("google/gemini-3.1-pro-preview")).toBe(30);
    expect(messageUnits("anthropic/claude-sonnet-5.5")).toBe(27);
    expect(messageUnits("spacexai/grok-4.20-reasoning")).toBe(11);
    for (const model of chatModels) {
      const units = messageUnits(model.id);
      const cost = costUsd(
        model.id,
        TYPICAL_INPUT_TOKENS,
        TYPICAL_OUTPUT_TOKENS
      );
      expect(cost, model.id).not.toBeNull();
      expect(
        Number.isSafeInteger(units) && units >= 1 && units <= MAX_MESSAGE_UNITS,
        model.id
      ).toBe(true);
      if (units > 1) {
        expect(units * UNIT_REVENUE_USD).toBeGreaterThanOrEqual(
          (cost as number) * (1 + USAGE_MARGIN)
        );
      }
    }
  });

  it("charges each plan at its own unit price", () => {
    expect(messageUnits("anthropic/claude-sonnet-5.5", undefined, "pro")).toBe(
      7
    );
    expect(
      messageUnits("anthropic/claude-sonnet-5.5", undefined, "business")
    ).toBe(27);
    expect(messageUnits("anthropic/claude-sonnet-5.5", undefined, "free")).toBe(
      7
    );
    expect(
      messageUnits("google/gemini-3.1-pro-preview", undefined, "pro")
    ).toBe(8);
    expect(
      messageUnits("spacexai/grok-4.20-non-reasoning", undefined, "free")
    ).toBe(3);
    expect(messageUnits("openai/gpt-6.1-terra", undefined, "pro")).toBe(4);
    expect(messageUnits("openai/gpt-6.2-sol", undefined, "pro")).toBe(7);
    expect(messageUnits(DEFAULT_CHAT_MODEL, undefined, "business")).toBe(1);
    for (const plan of ["pro", "business"]) {
      for (const model of chatModels) {
        const units = messageUnits(model.id, undefined, plan);
        const cost = costUsd(
          model.id,
          TYPICAL_INPUT_TOKENS,
          TYPICAL_OUTPUT_TOKENS
        ) as number;
        if (units > 1) {
          expect(units * unitRevenueFor(plan)).toBeGreaterThanOrEqual(
            cost * (1 + USAGE_MARGIN)
          );
        }
      }
    }
  });

  it("scales with the conversation, never below a typical turn, and stays capped", () => {
    expect(messageUnits("anthropic/claude-sonnet-5.5", 10)).toBe(
      messageUnits("anthropic/claude-sonnet-5.5")
    );
    expect(messageUnits("anthropic/claude-sonnet-5.5", 20_000)).toBeGreaterThan(
      messageUnits("anthropic/claude-sonnet-5.5")
    );
    expect(messageUnits("anthropic/claude-sonnet-5.5", 2_000_000)).toBe(
      MAX_MESSAGE_UNITS
    );
    expect(messageUnits(DEFAULT_CHAT_MODEL, 500_000)).toBe(1);
    expect(messageUnits("anthropic/claude-sonnet-5.5", Number.NaN)).toBe(
      messageUnits("anthropic/claude-sonnet-5.5")
    );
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
    expect(normalizeModelId("anthropic/claude-haiku-4.5")).toBe(
      "anthropic/claude-haiku-5.5"
    );
    expect(normalizeModelId("google/gemini-3-pro-preview")).toBe(
      "google/gemini-3.1-pro-preview"
    );
    expect(normalizeModelId("openai/gpt-4.1-mini")).toBe("openai/gpt-4.1-mini");
    expect(normalizeModelId("route:auto")).toBe("route:auto");
    expect(normalizeModelId("constructor")).toBe("constructor");
    expect(normalizeModelId("openai/gpt-5-mini")).toBe("openai/gpt-6-luna");
    expect(messageUnits(normalizeModelId("openai/gpt-5-mini"))).toBe(1);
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
    expect(
      await refreshGatewayCredit(async () => {
        throw new Error(
          "Free tier users do not have access to this model. Buy AI Gateway Credit"
        );
      })
    ).toBe("free_tier");
    expect(gatewayCreditActive()).toBe(false);
    resetGatewayCredit();
    expect(
      await refreshGatewayCredit(async () => {
        throw new Error("ECONNRESET");
      })
    ).toBe("unknown");
    expect(gatewayCreditActive()).toBe(false);
    resetGatewayCredit();
    expect(await refreshGatewayCredit(async () => undefined)).toBe("active");
    expect(gatewayDeniedModelIds()).toEqual([
      QWEN_GATEWAY_MODEL_ID,
      "openai/gpt-6-luna",
      "openai/gpt-6.1-terra",
      "openai/gpt-6.2-sol",
    ]);
  });

  it("caches the answer and probes once for concurrent callers", async () => {
    let calls = 0;
    const probe = async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await Promise.all([
      refreshGatewayCredit(probe),
      refreshGatewayCredit(probe),
      refreshGatewayCredit(probe),
    ]);
    await refreshGatewayCredit(probe);
    expect(calls).toBe(1);
    expect(gatewayCreditActive(Date.now() + 31 * 60_000)).toBe(false);
  });

  it("a refusal seen while a probe runs wins over that probe's answer", async () => {
    let release: () => void = () => undefined;
    const pending = refreshGatewayCredit(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    await new Promise((resolve) => setTimeout(resolve, 2));
    markGatewayCreditRefused();
    release();
    expect(await pending).toBe("free_tier");
    expect(gatewayCreditActive()).toBe(false);
  });

  it("a request waits a bounded time for a slow probe and treats it as closed", async () => {
    const started = Date.now();
    const value = await refreshGatewayCreditWithin(
      () => new Promise<void>(() => undefined),
      20
    );
    expect(Date.now() - started).toBeLessThan(1000);
    expect(value).toBe("unknown");
    expect(gatewayCreditActive()).toBe(false);
  });

  it("closes every credit model at once when one is refused at request time", async () => {
    await refreshGatewayCredit(async () => undefined);
    markGatewayCreditRefused();
    expect(gatewayCreditActive()).toBe(false);
    expect(gatewayDeniedModelIds()).toContain("anthropic/claude-sonnet-5.5");
  });
});

describe("saved agents", () => {
  it("run a retired model id on its replacement instead of failing", async () => {
    const { resolveAgentModel } = await import("@/lib/agents/model-invocation");
    expect(
      resolveAgentModel({
        modelProvider: "gateway",
        modelId: "anthropic/claude-3.7-sonnet-thinking",
      })
    ).toEqual({
      provider: "gateway",
      model: "anthropic/claude-sonnet-5.5",
    });
    for (const [saved, model] of [
      ["openai/gpt-5-mini", "openai/gpt-4.1-mini"],
      ["openai/o3-pro", "openai/gpt-6.2-sol"],
    ] as const) {
      expect(
        resolveAgentModel({ modelProvider: "gateway", modelId: saved })
      ).toEqual({ provider: "gateway", model });
    }
    expect(
      resolveAgentModel({ modelProvider: null, modelId: "made/up" })
    ).toEqual({ error: "model_not_allowed:made/up" });
  });
});
