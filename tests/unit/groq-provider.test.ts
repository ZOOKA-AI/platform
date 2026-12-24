import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";

/**
 * Groq is the third provider in the ladder (gateway → Google → Groq). These assertions pin
 * two things that are easy to get wrong: which provider a bare model id resolves to when
 * only a Groq key exists, and that a mistyped groq/ id cannot silently answer with a
 * different model.
 */
async function loadProvider(env: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }
  return import("@/lib/ai/providers");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

test("with only a Groq key configured, chat resolves through Groq", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: "groq-test-key",
  });

  assert.equal(provider.USE_GROQ, true);
  const model = provider.getLanguageModel("openai/gpt-4.1-mini");
  assert.equal(model.modelId, provider.GROQ_DEFAULT_MODEL);
  assert.equal(model.provider, "groq.chat");
  assert.equal(provider.canServeExactModel("openai/gpt-4.1-mini"), false);
  assert.throws(
    () =>
      provider.getLanguageModel("openai/gpt-4.1-mini", {
        admittedModels: ["openai/gpt-4.1-mini"],
      }),
    /not admitted/
  );
});

test("a routed direct Google request executes the priced model rather than the floating manual alias", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "",
    GEMINI_API_KEY: "test",
    GROQ_API_KEY: "",
  });
  const id = "google/gemini-2.5-flash-lite";
  assert.equal(provider.canServeExactModel("openai/gpt-4.1-mini"), false);
  assert.equal(
    provider.getLanguageModel(id, { admittedModels: [id] }).modelId,
    "gemini-2.5-flash-lite"
  );
  assert.equal(provider.describeModelRoute(id, [id]).expected, id);
});

test("an explicit groq model id is mapped to Groq's own catalogue id", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "gateway-key-present",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: "groq-test-key",
  });

  // A gateway key exists, so the fallback is off, but an explicit groq request still routes.
  assert.equal(provider.USE_GROQ, false);
  assert.equal(
    provider.getLanguageModel("groq/gpt-oss-20b").modelId,
    "openai/gpt-oss-20b"
  );
  assert.equal(
    provider.getLanguageModel("groq/gpt-oss-120b").modelId,
    "openai/gpt-oss-120b"
  );
});

test("a mistyped groq model id fails instead of answering with another model", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "gateway-key-present",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: "groq-test-key",
  });

  assert.throws(
    () => provider.getLanguageModel("groq/not-a-real-model"),
    /Unknown Groq model/
  );
});

test("a groq model id without a Groq key runs the same open model on the gateway", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "gateway-key-present",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: "",
  });

  // The same model, never a different one: openai/gpt-oss-20b answered on the free tier (2026-12-11).
  assert.deepEqual(provider.describeModelRoute("groq/gpt-oss-20b"), {
    provider: "gateway",
    expected: "openai/gpt-oss-20b",
  });
  assert.equal(provider.canServeExactModel("groq/gpt-oss-20b"), true);
  assert.equal(
    provider.getLanguageModel("groq/gpt-oss-20b").modelId,
    "openai/gpt-oss-20b"
  );
});

test("a groq model id is refused when neither Groq nor the gateway can serve it", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "",
    GEMINI_API_KEY: "direct-google",
    GROQ_API_KEY: "",
  });

  assert.equal(provider.canServeExactModel("groq/gpt-oss-20b"), false);
  assert.throws(
    () => provider.getLanguageModel("groq/gpt-oss-20b"),
    /neither is configured/
  );
});

test("existing providers keep priority when a gateway key is present", async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "gateway-key-present",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: "groq-test-key",
  });

  const model = provider.getLanguageModel("openai/gpt-4.1-mini");
  assert.notEqual(model.provider, "groq.chat");
});

test("provider readiness accepts a Groq key", async () => {
  const { getMissingModelProviderMessage } = await import(
    "@/lib/ai/provider-diagnostics"
  );
  assert.equal(
    getMissingModelProviderMessage("en", {
      aiGatewayApiKey: "",
      geminiApiKey: "",
      groqApiKey: "configured",
    }),
    null
  );
  assert.match(
    getMissingModelProviderMessage("en", {
      aiGatewayApiKey: "",
      geminiApiKey: "",
      groqApiKey: "",
    }) ?? "",
    /GROQ_API_KEY/
  );
});

test("LIVE: Groq answers a real chat completion through the provider layer", {
  skip: !process.env.GROQ_API_KEY,
  timeout: 60_000,
}, async () => {
  const provider = await loadProvider({
    AI_GATEWAY_API_KEY: "",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: process.env.GROQ_API_KEY as string,
  });
  const { generateText } = await import("ai");
  const result = await generateText({
    model: provider.getLanguageModel("groq/gpt-oss-20b"),
    prompt: "Reply with exactly one word: OK",
    maxOutputTokens: 200,
  });
  assert.match(
    result.text.trim(),
    /OK/i,
    `unexpected completion: ${result.text}`
  );
  assert.ok(
    result.usage?.totalTokens && result.usage.totalTokens > 0,
    "usage must be reported"
  );
});
