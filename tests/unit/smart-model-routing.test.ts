import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  allowedModelIds,
  chatModels,
  LEGACY_MODEL_ALIASES,
  modelSupportsTools,
  normalizeModelId,
  paidModelIds,
} from "@/lib/ai/models";
import { classifyTask } from "@/lib/ai/routing/classifier";
import {
  refreshGatewayCredit,
  resetGatewayCredit,
} from "@/lib/ai/routing/gateway-credit";
import {
  isAccessDenied,
  isAccessDeniedError,
  isCircuitOpen,
  recordModelAccessDenied,
  recordModelFailure,
  resetModelHealth,
} from "@/lib/ai/routing/health";
import {
  costUsd,
  delistedModelIds,
  MODEL_REGISTRY,
  registryModel,
} from "@/lib/ai/routing/registry";
import {
  costCeilingFor,
  NoEligibleModelError,
  parseRoutingSelection,
  type RouteInput,
  routeModel,
} from "@/lib/ai/routing/router";
import { requireTestFixture } from "./require-test-fixture";

const none = new Set<string>();
const base = (
  text: string,
  extra: Partial<RouteInput> = {},
  agentMode = false
): RouteInput => ({
  mode: "auto",
  task: classifyTask({ text, agentMode }),
  inputTokens: Math.ceil(text.length / 4) + 500,
  allowPaid: false,
  unavailable: none,
  costCeilingUsd: costCeilingFor("free"),
  ...extra,
});

beforeEach(() => {
  resetModelHealth();
  resetGatewayCredit();
});

afterEach(() => {
  resetModelHealth();
  resetGatewayCredit();
});

const retiredOpenAI = {
  "openai/gpt-5-mini": "openai/gpt-6-luna",
  "openai/gpt-5-nano": "openai/gpt-6-luna",
  "openai/gpt-5": "openai/gpt-6.2-sol",
  "openai/gpt-5-pro": "openai/gpt-6.2-sol",
  "openai/o3": "openai/gpt-6.2-sol",
  "openai/o3-pro": "openai/gpt-6.2-sol",
} as const;

describe("OpenAI migration", () => {
  test("six saved ids normalize, Terra is a separate gated choice", () => {
    for (const [legacy, id] of Object.entries(retiredOpenAI)) {
      assert.equal(normalizeModelId(legacy), id);
      assert.equal(normalizeModelId(id), id);
      assert.ok(!allowedModelIds.has(legacy) && !paidModelIds.has(legacy));
      assert.ok(modelSupportsTools(legacy));
    }
    for (const id of [
      ...Object.values(retiredOpenAI),
      "openai/gpt-6.1-terra",
    ]) {
      assert.ok(allowedModelIds.has(id) && paidModelIds.has(id));
      assert.equal(registryModel(id)?.gatewayAccess, "credit");
    }
  });

  test("the long-context rates switch at 272,001 input tokens", () => {
    for (const [id, shortIn, shortOut, longIn, longOut] of [
      ["openai/gpt-6-luna", 0.1, 0.5, 0.2, 0.75],
      ["openai/gpt-6.1-terra", 1, 5, 2, 7.5],
      ["openai/gpt-6.2-sol", 2, 10, 4, 15],
    ] as const) {
      assert.equal(
        costUsd(id, 272_000, 600),
        (272_000 * shortIn + 600 * shortOut) / 1e6
      );
      assert.equal(
        costUsd(id, 272_001, 600),
        (272_001 * longIn + 600 * longOut) / 1e6
      );
      assert.equal(costUsd(id, 1_000_000, 0), longIn);
    }
  });

  test("a generic credit result cannot open unverified models", async () => {
    await refreshGatewayCredit(async () => undefined);
    for (const allowPaid of [true, false]) {
      const input = base("hello", { allowPaid });
      const powerful = routeModel({ ...input, mode: "powerful" });
      for (const manualModelId of [
        "openai/gpt-6-luna",
        "openai/gpt-6.1-terra",
        "openai/gpt-6.2-sol",
      ]) {
        assert.ok(!powerful.candidates.includes(manualModelId));
        assert.throws(
          () => routeModel({ ...input, mode: "manual", manualModelId }),
          NoEligibleModelError
        );
      }
    }
  });

  test("only verified, vision-capable, affordable fallback ids are admitted", async () => {
    for (const allowPaid of [false, true]) {
      if (allowPaid) {
        await refreshGatewayCredit(async () => undefined);
      }
      for (const [manualModelId, target] of Object.entries(retiredOpenAI)) {
        const input = base("hello", {
          mode: "manual",
          manualModelId,
          allowPaid,
        });
        const decision = routeModel(input);
        const cap = requireTestFixture(costUsd(target, input.inputTokens, 400));
        assert.equal(decision.mode, "manual");
        assert.ok(decision.candidates.includes(decision.modelId));
        for (const id of decision.candidates) {
          const model = requireTestFixture(registryModel(id));
          assert.equal(model.gatewayAccess, "verified");
          assert.ok(!model.paid && model.vision && model.tools);
          assert.ok(
            requireTestFixture(costUsd(id, input.inputTokens, 400)) <= cap
          );
        }
      }
    }
  });

  test("refuse a saved Mini when its only affordable vision fallback is unavailable", () => {
    const input = base("hello", {
      mode: "manual",
      manualModelId: "openai/gpt-5-mini",
      allowPaid: true,
    });
    const id = "google/gemini-2.5-flash-lite";
    assert.equal(routeModel(input).modelId, id);
    for (const patch of [
      { unavailable: new Set([id]) },
      { costCeilingUsd: 0 },
      { costCeilingUsd: Number.POSITIVE_INFINITY },
      { inputTokens: Number.NaN },
      { inputTokens: 900_000, costCeilingUsd: 1 },
    ]) {
      assert.throws(
        () => routeModel({ ...input, ...patch }),
        NoEligibleModelError
      );
    }
    recordModelFailure(id);
    recordModelFailure(id);
    assert.throws(() => routeModel(input), NoEligibleModelError);
    resetModelHealth();
    recordModelAccessDenied(id);
    assert.throws(() => routeModel(input), NoEligibleModelError);
  });
});

describe("registry", () => {
  test("every selectable model has a registry entry", () => {
    for (const model of chatModels) {
      assert.ok(registryModel(model.id), model.id);
    }
  });
  test("every selectable model is one the gateway still publishes (updated catalog 2026-12-12)", () => {
    // Retired ids live on only as aliases.
    assert.deepEqual(delistedModelIds(), []);
    for (const [legacy, current] of Object.entries(LEGACY_MODEL_ALIASES)) {
      assert.equal(registryModel(legacy), undefined, legacy);
      assert.equal(normalizeModelId(legacy), current);
      assert.ok(registryModel(current)?.listed, current);
    }
  });
  test("cost uses per-million prices", () => {
    assert.equal(costUsd("openai/gpt-4.1-mini", 1_000_000, 0), 0.4);
    assert.equal(costUsd("unknown/model", 10, 10), null);
  });
  test("cost stays unknown when token counts are invalid", () => {
    for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
      assert.equal(costUsd("openai/gpt-4.1-mini", invalid, 100), null);
      assert.equal(costUsd("openai/gpt-4.1-mini", 100, invalid), null);
    }
    assert.equal(costUsd("openai/gpt-4.1-mini", 0, 0), 0);
  });
});

describe("classifier", () => {
  test("task types in Arabic and English", () => {
    assert.equal(classifyTask({ text: "مرحبا كيف حالك" }).type, "CHAT");
    assert.equal(
      classifyTask({ text: "اكتب دالة TypeScript ترتب مصفوفة" }).type,
      "CODING"
    );
    assert.equal(
      classifyTask({
        text: "TypeError: x is undefined at line 4, fix this bug",
      }).type,
      "DEBUGGING"
    );
    assert.equal(
      classifyTask({ text: "افتح قائمة المشاريع" }).type,
      "AGENT_EXECUTION"
    );
    assert.equal(
      classifyTask({ text: "حل هذا اللغز خطوة بخطوة" }).type,
      "REASONING"
    );
    assert.equal(
      classifyTask({ text: "ما هذا؟", hasImage: true }).type,
      "VISION"
    );
    assert.equal(
      classifyTask({ text: "hi", agentMode: true }).needsTools,
      true
    );
  });
});

describe("router", () => {
  test("manual choice is never replaced", () => {
    const decision = routeModel(
      base("اكتب كود", {
        mode: "manual",
        manualModelId: "anthropic/claude-haiku-5.5",
      })
    );
    assert.equal(decision.modelId, "anthropic/claude-haiku-5.5");
    assert.match(decision.reason, /^manual/);
  });
  test("route: prefix selects a mode; a model id is manual", () => {
    assert.equal(parseRoutingSelection("route:economy"), "economy");
    assert.equal(parseRoutingSelection("route:bogus"), "auto");
    assert.equal(parseRoutingSelection("openai/gpt-4.1-mini"), "manual");
  });
  test("simple chat goes to a cheap model, coding to a stronger one", () => {
    const simple = routeModel(base("ما عاصمة الإمارات؟"));
    const coding = routeModel(
      base("اكتب دالة TypeScript تتحقق من رقم هاتف إماراتي مع اختبارات")
    );
    const simpleModel = requireTestFixture(registryModel(simple.modelId));
    const codingModel = requireTestFixture(registryModel(coding.modelId));
    assert.ok(
      codingModel.quality >= simpleModel.quality,
      `${coding.modelId} vs ${simple.modelId}`
    );
    // claude-haiku-4.5 is refused by the free-tier gateway account, so the free plan gets gpt-4.1-mini.
    assert.equal(coding.modelId, "openai/gpt-4.1-mini");
  });
  test("AUTO chooses the cheapest model that meets the task tier", () => {
    const simple = routeModel(base("hello"));
    assert.equal(simple.modelId, "groq/gpt-oss-20b");
    assert.match(simple.reason, /cheapest model meeting the economy tier/);
    const vision = routeModel({
      ...base("hello"),
      task: classifyTask({ text: "hello", hasImage: true }),
    });
    assert.equal(registryModel(vision.modelId)?.vision, true);
  });
  test("never picks a delisted, tool-less or paid model on a free plan", () => {
    for (const mode of [
      "auto",
      "fast",
      "balanced",
      "powerful",
      "economy",
    ] as const) {
      const decision = routeModel(
        base("design a full system architecture for a marketplace", { mode })
      );
      const model = requireTestFixture(registryModel(decision.modelId));
      assert.ok(
        model.listed && model.tools && !model.paid,
        `${mode}: ${decision.modelId}`
      );
    }
  });
  test("powerful on a paid plan may use paid models", async () => {
    // GPT-5 Mini left the catalog on 2026-12-13 (the gateway answered 400); the powerful paid
    // models are the credit-backed ones, open once the account has credit.
    assert.equal(await refreshGatewayCredit(async () => undefined), "active");
    const decision = routeModel(
      base("refactor this architecture", {
        mode: "powerful",
        allowPaid: true,
        costCeilingUsd: 0.1,
      })
    );
    assert.ok(requireTestFixture(registryModel(decision.modelId)).quality >= 4);
  });
  test("vision tasks exclude models without vision", () => {
    const task = classifyTask({ text: "صف الصورة", hasImage: true });
    const decision = routeModel({ ...base("x"), task, mode: "economy" });
    assert.equal(
      requireTestFixture(registryModel(decision.modelId)).vision,
      true
    );
  });
  test("unconfigured providers are skipped", () => {
    const groq = new Set(
      MODEL_REGISTRY.filter((m) => m.provider === "groq").map((m) => m.id)
    );
    const decision = routeModel(
      base("hello", { mode: "economy", unavailable: groq })
    );
    assert.ok(!decision.modelId.startsWith("groq/"));
  });
  test("cost ceiling moves the choice to a cheaper model", () => {
    const decision = routeModel(
      base("refactor the architecture ".repeat(100), {
        mode: "powerful",
        costCeilingUsd: 0.0005,
      })
    );
    assert.ok((decision.estimatedCostUsd ?? 1) <= 0.0005, decision.reason);
    for (const id of decision.candidates) {
      assert.ok(!decision.rejected.some((entry) => entry.id === id));
    }
    assert.ok(!decision.candidates.includes("openai/gpt-4.1-mini"));
  });
  test("no automatic request is admitted on an invalid or insufficient estimate", () => {
    for (const costCeilingUsd of [
      0,
      -1,
      Number.POSITIVE_INFINITY,
      Number.NaN,
    ]) {
      assert.throws(
        () => routeModel(base("hello", { costCeilingUsd })),
        NoEligibleModelError
      );
    }
    assert.throws(
      () => routeModel(base("hello", { inputTokens: Number.NaN })),
      NoEligibleModelError
    );
    const unavailable = new Set(MODEL_REGISTRY.map((model) => model.id));
    assert.throws(
      () => routeModel(base("hello", { unavailable })),
      NoEligibleModelError
    );
  });
  test("an open circuit removes a failing model until it recovers", () => {
    const first = routeModel(base("اكتب دالة TypeScript"));
    recordModelFailure(first.modelId);
    recordModelFailure(first.modelId);
    assert.equal(isCircuitOpen(first.modelId), true);
    const second = routeModel(base("اكتب دالة TypeScript"));
    assert.notEqual(second.modelId, first.modelId);
    assert.ok(
      second.rejected.some(
        (r) => r.id === first.modelId && /circuit/.test(r.why)
      )
    );
  });
  test("never routes to a model the gateway account is denied", () => {
    for (const mode of [
      "auto",
      "fast",
      "balanced",
      "powerful",
      "economy",
    ] as const) {
      for (const allowPaid of [false, true]) {
        const decision = routeModel(
          base(
            "اكتب دالة TypeScript وافتح المشاريع",
            { mode, allowPaid, costCeilingUsd: 0.1 },
            true
          )
        );
        assert.notEqual(
          decision.modelId,
          "anthropic/claude-haiku-5.5",
          `${mode}/${allowPaid}`
        );
      }
    }
  });
  test("an access refusal from the provider removes that model for hours", () => {
    const reason =
      "GatewayInternalServerError: Free tier users do not have access to this model. Add AI Gateway credits";
    assert.equal(isAccessDeniedError(reason), true);
    assert.equal(isAccessDeniedError("ECONNRESET"), false);
    const first = routeModel(base("اكتب دالة TypeScript"));
    recordModelAccessDenied(first.modelId);
    assert.equal(isAccessDenied(first.modelId), true);
    assert.equal(
      isAccessDenied(first.modelId, Date.now() + 7 * 3_600_000),
      false
    );
    const second = routeModel(base("اكتب دالة TypeScript"));
    assert.notEqual(second.modelId, first.modelId);
  });
  test("manual still honors a denied model; only the provider fallback applies", () => {
    const decision = routeModel(
      base("x", { mode: "manual", manualModelId: "anthropic/claude-haiku-5.5" })
    );
    assert.equal(decision.modelId, "anthropic/claude-haiku-5.5");
  });
  test("credit models become routable only after the gateway answered one", async () => {
    const credit = MODEL_REGISTRY.filter(
      (model) => model.gatewayAccess === "credit"
    ).map((model) => model.id);
    assert.ok(credit.length > 0);
    const before = routeModel(
      base("refactor this architecture", {
        mode: "powerful",
        allowPaid: true,
        costCeilingUsd: 0.1,
      })
    );
    assert.ok(!credit.includes(before.modelId), before.modelId);
    assert.ok(
      before.rejected.some(
        (entry) => credit.includes(entry.id) && /credit/.test(entry.why)
      )
    );
    // A refused probe keeps them closed; a successful one opens them.
    assert.equal(
      await refreshGatewayCredit(async () => {
        throw new Error("Free tier users do not have access to this model");
      }),
      "free_tier"
    );
    assert.ok(
      !credit.includes(
        routeModel(
          base("refactor this architecture", {
            mode: "powerful",
            allowPaid: true,
            costCeilingUsd: 0.1,
          })
        ).modelId
      )
    );
    resetGatewayCredit();
    assert.equal(await refreshGatewayCredit(async () => undefined), "active");
    const after = routeModel(
      base("refactor this architecture", {
        mode: "powerful",
        allowPaid: true,
        costCeilingUsd: 0.1,
      })
    );
    assert.ok(credit.includes(after.modelId), after.modelId);
  });
});
