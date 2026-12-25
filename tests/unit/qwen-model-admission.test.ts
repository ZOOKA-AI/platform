import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  allowedModelIds,
  chatModels,
  DEFAULT_CHAT_MODEL,
  normalizeModelId,
  paidModelIds,
} from "@/lib/ai/models";
import {
  refreshGatewayCredit,
  resetGatewayCredit,
} from "@/lib/ai/routing/gateway-credit";
import {
  assertQwenGatewayAccess,
  costUsd,
  gatewayDeniedModelIds,
  QWEN_GATEWAY_MODEL_ID,
  registryModel,
} from "@/lib/ai/routing/registry";
import {
  NoEligibleModelError,
  type RouteInput,
  routeModel,
} from "@/lib/ai/routing/router";

const input: RouteInput = {
  mode: "auto",
  task: {
    type: "CHAT",
    complexity: "low",
    needsTools: false,
    needsVision: false,
    signals: [],
  },
  inputTokens: 100,
  allowPaid: true,
  unavailable: new Set<string>(),
  costCeilingUsd: 1,
};

beforeEach(resetGatewayCredit);
afterEach(resetGatewayCredit);

describe("Qwen gateway catalogue pending account verification", () => {
  test("canonical model is displayed as a gated paid-credit catalogue entry", () => {
    const id = QWEN_GATEWAY_MODEL_ID;
    assert.equal(id, "alibaba/qwen3.8-27b");
    assert.equal(chatModels.filter((model) => model.id === id).length, 1);
    assert.equal(allowedModelIds.has(id), true);
    assert.equal(paidModelIds.has(id), true);
    const model = registryModel(id);
    assert.equal(model?.listed, true);
    assert.equal(model?.awaitingAccessVerification, true);
    assert.equal(model?.gatewayAccess, "credit");
    assert.equal(model?.paid, true);
    assert.equal(model?.contextWindow, 131_072);
    assert.equal(model?.inUsdPerMTok, 0.99);
    assert.equal(model?.outUsdPerMTok, 3);
    assert.equal(costUsd(id, 1_000_000, 1_000_000), 3.99);
    assert.ok(gatewayDeniedModelIds().includes(id));
  });

  test("a successful synthetic generic credit signal cannot admit Qwen", async () => {
    assert.equal(await refreshGatewayCredit(async () => undefined), "active");
    assert.ok(gatewayDeniedModelIds().includes(QWEN_GATEWAY_MODEL_ID));
    for (const mode of [
      "auto",
      "fast",
      "balanced",
      "powerful",
      "economy",
    ] as const) {
      const decision = routeModel({ ...input, mode });
      assert.notEqual(decision.modelId, QWEN_GATEWAY_MODEL_ID);
      assert.ok(!decision.candidates.includes(QWEN_GATEWAY_MODEL_ID));
      assert.ok(
        decision.rejected.some(
          ({ id, why }) =>
            id === QWEN_GATEWAY_MODEL_ID && why === "model access unverified"
        )
      );
    }
  });

  test("manual selection fails closed even with paid permission and synthetic credit", async () => {
    await refreshGatewayCredit(async () => undefined);
    for (const allowPaid of [false, true]) {
      assert.throws(
        () =>
          routeModel({
            ...input,
            mode: "manual",
            manualModelId: QWEN_GATEWAY_MODEL_ID,
            allowPaid,
          }),
        NoEligibleModelError
      );
    }
  });

  test("model factory guard refuses Qwen and leaves unrelated model behavior alone", () => {
    assert.throws(
      () => assertQwenGatewayAccess(QWEN_GATEWAY_MODEL_ID),
      /unverified/
    );
    assert.doesNotThrow(() => assertQwenGatewayAccess(DEFAULT_CHAT_MODEL));
    assert.doesNotThrow(() => assertQwenGatewayAccess("openai/gpt-6-luna"));
  });

  test("default and legacy Groq selection are unchanged; no silent alias", () => {
    assert.equal(DEFAULT_CHAT_MODEL, "openai/gpt-4.1-mini");
    assert.equal(normalizeModelId("groq/qwen3-27b"), "groq/qwen3-27b");
    assert.equal(allowedModelIds.has("groq/qwen3-27b"), false);
    assert.equal(normalizeModelId("qwen/qwen3.8-27b"), "qwen/qwen3.8-27b");
  });
});
