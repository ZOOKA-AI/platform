import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { allowedModelIds, chatModels, normalizeModelId, paidModelIds } from "@/lib/ai/models";
import { agentPresets } from "@/lib/ai/agent-presets";
import { costUsd, registryModel } from "@/lib/ai/routing/registry";

const LEGACY = "openai/gpt-5-mini";
const LUNA = "openai/gpt-6-luna";

describe("GPT-5 Mini to GPT-6 Luna migration (gateway catalog 2026-12-12)", () => {
  test("a saved pick or old chat naming GPT-5 Mini is read as Luna", () => {
    assert.equal(normalizeModelId(LEGACY), LUNA);
    assert.equal(normalizeModelId(LUNA), LUNA);
  });

  test("prototype keys are never treated as aliases", () => {
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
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

  test("price per million tokens: 0.10 in and 0.50 out, cheaper than GPT-5 Mini's 0.25 and 2.00", () => {
    assert.equal(costUsd(LUNA, 1_000_000, 0), 0.1);
    assert.equal(costUsd(LUNA, 0, 1_000_000), 0.5);
    const mini = { in: 0.25, out: 2 };
    assert.ok(0.1 < mini.in && 0.5 < mini.out);
    assert.equal(Math.round((1 - 0.1 / mini.in) * 100), 60);
    assert.equal(Math.round((1 - 0.5 / mini.out) * 100), 75);
  });

  test("agent presets name only models that exist in the registry", () => {
    for (const preset of agentPresets) {
      for (const id of preset.modelIds) assert.ok(registryModel(id), `${preset.id}: ${id}`);
    }
  });

  test("the chat route still reads the alias before routing and enforces the paid gate after it", () => {
    const route = readFileSync("app/(chat)/api/chat/route.ts", "utf8");
    const alias = route.indexOf("selectedChatModel = normalizeModelId(selectedChatModel)");
    const gate = route.indexOf("paidModelIds.has(selectedChatModel)");
    const router = route.indexOf("routingMode === \"manual\"");
    assert.ok(alias > -1 && gate > -1 && router > -1);
    assert.ok(alias < router, "alias is resolved before the manual-model checks");
    assert.ok(alias < gate, "paid gate sees the migrated id");
  });
});
