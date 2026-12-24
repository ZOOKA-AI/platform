import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { agentPresets } from "@/lib/ai/agent-presets";
import {
  allowedModelIds,
  chatModels,
  normalizeModelId,
  paidModelIds,
} from "@/lib/ai/models";
import { costUsd, registryModel } from "@/lib/ai/routing/registry";

const LEGACY = "openai/gpt-5-mini";
const LUNA = "openai/gpt-6-luna";

describe("GPT-5 Mini to GPT-6 Luna migration (gateway catalog 2026-12-12)", () => {
  test("a saved pick or old chat naming GPT-5 Mini is read as Luna", () => {
    assert.equal(normalizeModelId(LEGACY), LUNA);
    assert.equal(normalizeModelId(LUNA), LUNA);
  });

  test("prototype keys are never treated as aliases", () => {
    for (const key of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
    ]) {
      assert.equal(normalizeModelId(key), key);
    }
  });

  test("the legacy id is no longer selectable or priced, Luna is", () => {
    assert.equal(registryModel(LEGACY), undefined);
    assert.equal(allowedModelIds.has(LEGACY), false);
    assert.equal(allowedModelIds.has(LUNA), true);
    assert.ok(chatModels.some((m) => m.id === LUNA && m.name === "GPT-6 Luna"));
  });

  test("Luna keeps the paid-plan gate GPT-5 Mini had, so migration cannot unlock it for free plans", () => {
    assert.equal(paidModelIds.has(LUNA), true);
    assert.equal(paidModelIds.has(LEGACY), false);
    assert.equal(registryModel(LUNA)?.paid, true);
  });

  test("Luna needs gateway credit (computed at runtime), not assumed served on the free tier", () => {
    assert.equal(registryModel(LUNA)?.gatewayAccess, "credit");
  });

  test("Luna is capable of what the agent needs", () => {
    const luna = registryModel(LUNA);
    assert.equal(luna?.tools, true);
    assert.equal(luna?.vision, true);
    assert.equal(luna?.reasoning, true);
  });

  test("price per million accounts for the long-input tier", () => {
    assert.equal(costUsd(LUNA, 1_000_000, 0), 0.2);
    assert.equal(costUsd(LUNA, 0, 1_000_000), 0.5);
    assert.equal(costUsd(LUNA, 200_000, 0), 0.02);
    assert.equal(costUsd(LUNA, 1_000_000, 1_000_000), 0.95);
  });

  test("agent presets name only models that exist in the registry", () => {
    for (const preset of agentPresets) {
      for (const id of preset.modelIds) {
        assert.ok(registryModel(id), `${preset.id}: ${id}`);
        assert.equal(paidModelIds.has(id), false);
      }
    }
  });

  test("the chat route still reads the alias before routing and enforces the paid gate after it", () => {
    const route = readFileSync("app/(chat)/api/chat/route.ts", "utf8");
    const alias = route.indexOf(
      "selectedChatModel = normalizeModelId(selectedChatModel)"
    );
    const gate = route.indexOf("paidModelIds.has(selectedChatModel)");
    const router = route.indexOf('routingMode === "manual"');
    assert.ok(alias > -1 && gate > -1 && router > -1);
    assert.ok(
      alias < router,
      "alias is resolved before the manual-model checks"
    );
    assert.ok(alias < gate, "paid gate sees the migrated id");
  });
});
