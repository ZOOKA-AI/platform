import assert from "node:assert/strict";
import { test } from "vitest";
import { selectGatewayImageModelMetadata } from "@/lib/media/gateway-image-catalog";

const imageIds = [
  "bfl/flux-2-pro",
  "bfl/flux-2-klein-4b",
  "openai/gpt-image-2.6-sunburst",
  "openai/gpt-image-2.6-flare",
];
const nanoPrices = {
  "google/gemini-3-pro-image": "0.1344",
  "google/gemini-3.1-flash-image": "0.067",
  "google/gemini-3.1-flash-lite-image": "0.034",
  "google/gemini-nano-banana-2.1": "0.0336",
  "google/gemini-nano-banana-3": "0.0336",
};
const catalog = [
  ...imageIds.map((id) => ({
    id,
    type: "image",
    tags: ["image-generation"],
  })),
  ...Object.keys(nanoPrices).map((id) => ({
    id,
    type: "language",
    tags: ["image-generation", "vision"],
  })),
];

test("describes the unchanged legacy default without granting execution", () => {
  assert.deepEqual(selectGatewayImageModelMetadata(undefined, catalog), {
    status: "catalog-only",
    modelId: "bfl/flux-2-pro",
    role: "legacy-default",
    catalogType: "image",
    protocol: "imageModel",
    catalogPresent: true,
    referencePrice: null,
    source: "default",
    runtimeSupport: "existing-default",
    executionAuthorized: false,
    reason: "monetary-reservation-and-acceptance-required",
  });
});

test("allows pinned native image alternatives only as metadata", () => {
  for (const modelId of imageIds.slice(1)) {
    const selection = selectGatewayImageModelMetadata(modelId, catalog);
    assert.equal(selection.status, "catalog-only");
    if (selection.status !== "catalog-only") {
      throw new Error("missing candidate");
    }
    assert.equal(selection.modelId, modelId);
    assert.equal(selection.protocol, "imageModel");
    assert.equal(selection.referencePrice, null);
    assert.equal(selection.runtimeSupport, "candidate-not-wired");
    assert.equal(selection.source, "explicit");
    assert.equal(selection.catalogPresent, true);
    assert.equal(selection.executionAuthorized, false);
  }
});

test("Nano Banana is a gateway language model with generated files, never imageModel", () => {
  for (const [modelId, usd] of Object.entries(nanoPrices)) {
    const selection = selectGatewayImageModelMetadata(modelId, catalog);
    assert.equal(selection.status, "catalog-only");
    if (selection.status !== "catalog-only") {
      throw new Error("missing Nano candidate");
    }
    assert.equal(selection.modelId, modelId);
    assert.equal(selection.catalogType, "language");
    assert.equal(selection.protocol, "generated-files");
    assert.equal(selection.runtimeSupport, "candidate-not-wired");
    assert.equal(selection.catalogPresent, true);
    assert.equal(selection.executionAuthorized, false);
    assert.deepEqual(selection.referencePrice, {
      usd,
      size: "1K",
      basis: "image-output-only",
      observedDate: "2026-12-25",
      source: "vercel-public-model-catalog",
      isExecutableQuote: false,
    });
  }
});

test("matching id with wrong catalog type or missing capability provides no presence evidence", () => {
  const id = "google/gemini-nano-banana-3";
  for (const reported of [
    { id, type: "image", tags: ["image-generation"] },
    { id, type: "language", tags: ["vision"] },
  ]) {
    const selection = selectGatewayImageModelMetadata(id, [reported]);
    assert.equal(selection.status, "catalog-only");
    if (selection.status !== "catalog-only") {
      throw new Error("missing candidate");
    }
    assert.equal(selection.catalogPresent, false);
    assert.equal(selection.executionAuthorized, false);
    assert.equal(selection.referencePrice?.isExecutableQuote, false);
  }
});

test("explicit unlisted model never silently falls back to the legacy model", () => {
  const id = "google/gemini-nano-banana-3";
  const selection = selectGatewayImageModelMetadata(id, [catalog[0]]);
  assert.equal(selection.status, "catalog-only");
  if (selection.status !== "catalog-only") {
    throw new Error("missing candidate");
  }
  assert.equal(selection.modelId, id);
  assert.equal(selection.protocol, "generated-files");
  assert.equal(selection.catalogPresent, false);
  assert.equal(selection.executionAuthorized, false);
});

test("catalog visibility never proves runtime support or permission", () => {
  for (const id of [undefined, ...catalog.map((entry) => entry.id)]) {
    for (const observed of [[], catalog]) {
      assert.equal(
        selectGatewayImageModelMetadata(id, observed).executionAuthorized,
        false
      );
    }
  }
});

test("rejects arbitrary strings, fuzzy aliases, suffixes, coercion and nonstrings", () => {
  const invalid = [
    null,
    "",
    "auto",
    " bfl/flux-2-pro",
    "bfl/flux-2-pro ",
    "BFL/flux-2-pro",
    "openai/gpt-image-2.6",
    "openai/gpt-image-2.6-flare-preview",
    "gemini-nano-banana-3",
    "google/gemini-nano-banana-3-preview",
    "__proto__",
    "constructor",
    1,
    {},
    { toString: () => imageIds[0] },
  ];
  for (const id of invalid) {
    assert.deepEqual(selectGatewayImageModelMetadata(id, catalog), {
      status: "unsupported",
      executionAuthorized: false,
      reason: "unknown-model",
    });
  }
});

test("claimed catalog listing cannot add an arbitrary alias", () => {
  assert.deepEqual(
    selectGatewayImageModelMetadata("untrusted/alias", [
      { id: "untrusted/alias", type: "language", tags: ["image-generation"] },
    ]),
    {
      status: "unsupported",
      executionAuthorized: false,
      reason: "unknown-model",
    }
  );
});
