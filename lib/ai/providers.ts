import { gateway } from "@ai-sdk/gateway";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV3 } from "@ai-sdk/provider";
import {
  customProvider,
  extractReasoningMiddleware,
  generateText,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import { isTestEnvironment } from "../constants";
import {
  dropAllReasoning,
  dropPriorTurnReasoning,
  openAIToolHistory,
  toolFreeGptOssHistory,
} from "./openai-tool-history";
import {
  CREDIT_PROBE_MODEL,
  type GatewayCreditProbe,
} from "./routing/gateway-credit";
import { assertQwenGatewayAccess } from "./routing/registry";

const THINKING_SUFFIX_REGEX = /-thinking$/;

// Direct Google fallback: when the AI Gateway is not configured (no
// AI_GATEWAY_API_KEY and no Vercel OIDC runtime) but a GEMINI_API_KEY is
// present, route every request straight to Google's Generative Language API.
const USE_DIRECT_GOOGLE =
  !process.env.AI_GATEWAY_API_KEY && !!process.env.GEMINI_API_KEY;

// Groq fallback. The gateway is the first choice and Google the second; Groq is the
// third so that a deployment with a Groq key and nothing else can still answer. It is
// also selectable per request by asking for one of GROQ_MODELS, which keeps the existing
// providers untouched and reachable.
const GROQ_API_KEY = process.env.GROQ_API_KEY?.trim();
export const USE_GROQ =
  !process.env.AI_GATEWAY_API_KEY &&
  !process.env.GEMINI_API_KEY?.trim() &&
  !!GROQ_API_KEY;

export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";

// Groq's own catalogue ids do not follow the registry's provider/model convention, so the
// mapping is explicit. A wrong id must fail loudly instead of silently answering with a
// different model, which is why nothing here is derived from the model id at runtime.
export const GROQ_MODELS: Record<string, string> = {
  "groq/gpt-oss-120b": "openai/gpt-oss-120b",
  "groq/gpt-oss-20b": "openai/gpt-oss-20b",
  "groq/qwen3-27b": "qwen/qwen3.6-27b",
};

// The direct Groq SDK sends a list for multipart user content. GPT-OSS
// expects a string for text. Keep files, tool exchanges and saved turns intact.
const groqTextHistory: LanguageModelMiddleware = {
  specificationVersion: "v3",
  transformParams: async ({ params }) => ({
    ...params,
    prompt: params.prompt.map((message) => {
      if (message.role !== "user" || message.content.length === 1) {
        return message;
      }
      const parts = message.content;
      if (!parts.every((part) => part.type === "text")) {
        return message;
      }
      return {
        ...message,
        content: [
          { type: "text", text: parts.map((part) => part.text).join("") },
        ],
      };
    }),
  }),
};

const directGroq = GROQ_API_KEY ? createGroq({ apiKey: GROQ_API_KEY }) : null;
const groqWithKey = directGroq
  ? (id: string) => {
      const model = directGroq(id);
      return id === GROQ_DEFAULT_MODEL || id === "openai/gpt-oss-20b"
        ? wrapLanguageModel({ model, middleware: groqTextHistory })
        : model;
    }
  : null;

export function isGroqConfigured() {
  return !!GROQ_API_KEY;
}

/**
 * Whether ordinary ids go to the AI Gateway (no direct-Google or Groq-only fallback in force).
 * The gateway serves the same open models as GROQ_MODELS (openai/gpt-oss-*), which answered on
 * this account's free tier on 2026-12-11, so a groq/* id no longer needs a Groq key to work.
 */
const GATEWAY_SERVES = !USE_DIRECT_GOOGLE && !USE_GROQ;

/**
 * One short request to the cheapest model that needs gateway credit (gateway-credit.ts). It
 * answers only if the account holds credit; the free tier refuses it with a 403. Null when this
 * deployment does not use the gateway, or in tests, so nothing is ever called there.
 */
export function gatewayCreditProbe(): GatewayCreditProbe | null {
  if (isTestEnvironment || !GATEWAY_SERVES) {
    return null;
  }
  return async () => {
    await generateText({
      model: gateway.languageModel(CREDIT_PROBE_MODEL),
      prompt: "ok",
      maxOutputTokens: 1,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(8000),
    });
  };
}

const DIRECT_MODEL = "gemini-flash-lite-latest";
const DIRECT_MODEL_REASONING = "gemini-pro-latest";

// Model the gateway always serves on the free credit tier. When a user picks a
// model the gateway refuses (RestrictedModelsError, HTTP 403 "Free tier users
// do not have access to this model"), we transparently answer with this one
// instead of failing the whole request.
export const GATEWAY_FALLBACK_MODEL = "openai/gpt-4.1-mini";

/**
 * True for the errors that mean "this model id cannot serve the request right
 * now": the free tier restriction the gateway returns as 403, and the 404/410 a
 * retired or renamed model returns. Both are model problems, not user problems,
 * so the request is retried once against GATEWAY_FALLBACK_MODEL.
 */
function isUnavailableModelError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    const text = `${String(record.message ?? "")} ${String(
      record.responseBody ?? ""
    )}`;
    if (
      record.name === "RestrictedModelsError" ||
      text.includes("RestrictedModelsError") ||
      text.includes("Free tier users do not have access")
    ) {
      return true;
    }
    const lower = text.toLowerCase();
    if (
      record.name === "GatewayModelNotFoundError" ||
      lower.includes("model not found") ||
      lower.includes("no such model") ||
      lower.includes("model_not_found") ||
      lower.includes("unknown model") ||
      record.statusCode === 404 ||
      record.statusCode === 410
    ) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

/**
 * True for a gateway rate limit on the requested model (429 / GatewayRateLimitError). Production
 * 2026-11-29 (chat 2014d4b0): a multi-step Agent run on google/gemini-2.5-flash-lite reached the
 * team limit of 5 requests per minute per region at its fourth step and the reply was cut off; a
 * multi-step run makes one model request per step, so one task can hit that limit by itself. The
 * step is now answered by GATEWAY_FALLBACK_MODEL instead, and reported like any other fallback.
 */
export function isRateLimitedModelError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    const text =
      `${String(record.message ?? "")} ${String(record.responseBody ?? "")}`.toLowerCase();
    if (
      record.name === "GatewayRateLimitError" ||
      record.type === "rate_limit_exceeded" ||
      record.statusCode === 429 ||
      text.includes("rate_limit_exceeded") ||
      text.includes("rate limit exceeded")
    ) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

/** Reported once per request when the requested model could not serve it. */
export interface ModelFallbackEvent {
  from: string;
  to: string;
  reason: string;
}

export interface LanguageModelHooks {
  onFallback?: (event: ModelFallbackEvent) => void;
  /** Present for automatic routing only. Fallbacks must satisfy the same admission check. */
  admittedModels?: readonly string[];
}

export function canServeExactModel(modelId: string) {
  if (isTestEnvironment) {
    return true;
  }
  if (modelId.startsWith("groq/")) {
    return Boolean(GROQ_MODELS[modelId] && (groqWithKey || GATEWAY_SERVES));
  }
  if (USE_GROQ) {
    return false;
  }
  return !USE_DIRECT_GOOGLE || modelId.startsWith("google/");
}

/**
 * The line of the system prompt that tells the model which model it is. It is built in one place so
 * the fallback below can find it and correct it: without that, a reply served by the fallback model
 * would still introduce itself as the model the user picked, and the reverse - a model guessing an
 * identity ("I am GPT-4") under a selector that says Claude - is exactly what a live test caught.
 */
export const MODEL_IDENTITY_PREFIX = "Model identity:";

export function modelIdentityLine(modelId: string) {
  return `${MODEL_IDENTITY_PREFIX} you are Zooka, and this reply is generated by the model \`${modelId}\`. If the user asks which model you are, answer with exactly that id. Never claim to be GPT-4, ChatGPT, Claude, Gemini or any other model unless that is this id; do not guess.`;
}

interface PromptMessage {
  role: string;
  content: unknown;
}

/** Rewrites the identity line inside a provider-level prompt. Other content is untouched. */
export function rewriteModelIdentity<T extends PromptMessage[]>(
  prompt: T,
  modelId: string
): T {
  const line = new RegExp(`${MODEL_IDENTITY_PREFIX}[^\\n]*`);
  return prompt.map((message) =>
    message.role === "system" &&
    typeof message.content === "string" &&
    line.test(message.content)
      ? {
          ...message,
          content: message.content.replace(line, modelIdentityLine(modelId)),
        }
      : message
  ) as T;
}

function fallbackReason(error: unknown): string {
  const text =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.slice(0, 200);
}

/**
 * A provider-side failure worth one try on another provider: a 5xx, an overloaded or unavailable
 * upstream, or a connection that broke before the reply started. A cancelled request is not one.
 */
export function isTransientProviderError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    if (record.name === "AbortError" || record.name === "TimeoutError") {
      return false;
    }
    const status = Number(record.statusCode ?? record.status);
    if (Number.isFinite(status) && status >= 500 && status <= 599) {
      return true;
    }
    const text =
      `${String(record.message ?? "")} ${String(record.responseBody ?? "")}`.toLowerCase();
    if (
      text.includes("overloaded") ||
      text.includes("service unavailable") ||
      text.includes("bad gateway") ||
      text.includes("upstream connect error") ||
      text.includes("econnreset") ||
      text.includes("socket hang up")
    ) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

/**
 * A 400 caused by the stored conversation rather than by the new message: a tool call whose name
 * the provider rejects (input[N].name), or reasoning items one provider encrypted for itself that
 * another refuses after a model switch. Production 2026-12-12 06:18Z had both. The same model is
 * asked once more with the history cleaned; nothing the user wrote is dropped.
 */
export function isHistoryShapeError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    const status = Number(record.statusCode ?? record.status);
    const text =
      `${String(record.message ?? "")} ${String(record.responseBody ?? "")}`.toLowerCase();
    if (
      (!Number.isFinite(status) || status === 400) &&
      (/input\[\d+\]\.name/.test(text) ||
        text.includes("encrypted_content") ||
        text.includes("encrypted content") ||
        text.includes("could not be verified") ||
        (text.includes("reasoning") && text.includes("item")) ||
        text.includes("invalid 'input"))
    ) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

/** Gateway and SDK wrappers can put a billing refusal below a retryable 429/5xx. */
function isBillingRefusal(error: unknown): boolean {
  const pending = [error];
  const seen = new Set<unknown>();
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (
        /\b(?:quota_for_entity_exceeded|insufficient_quota|insufficient_credits|payment_required)\b/i.test(
          value
        )
      ) {
        return true;
      }
      continue;
    }
    if (!value || typeof value !== "object" || seen.has(value)) {
      continue;
    }
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (
      [record.statusCode, record.status].some((v) => v === 402 || v === "402")
    ) {
      return true;
    }
    pending.push(
      record.cause,
      record.lastError,
      record.error,
      record.data,
      record.response,
      record.code,
      record.type,
      record.message,
      record.responseBody
    );
    if (Array.isArray(record.errors)) {
      for (const item of record.errors) {
        pending.push(item);
      }
    }
  }
  return false;
}

/** True for an abort or timeout anywhere in the error's cause chain. */
export function isAbortError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const name = String((current as { name?: unknown }).name ?? "");
    if (name === "AbortError" || name === "TimeoutError") {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** A model to try after the gateway fallback, on another provider. */
export interface SecondaryModel {
  id: string;
  model: () => LanguageModelV3;
}

function configuredSecondaryModels(): SecondaryModel[] {
  const out: SecondaryModel[] = [];
  if (groqWithKey) {
    out.push({
      id: "groq/gpt-oss-120b",
      model: () => groqWithKey(GROQ_DEFAULT_MODEL),
    });
  }
  if (process.env.GEMINI_API_KEY?.trim()) {
    out.push({
      id: `google/${DIRECT_MODEL}`,
      model: () => googleWithKey(DIRECT_MODEL),
    });
  }
  return out;
}

export function restrictedModelFallbackMiddleware(
  modelId: string,
  hooks: LanguageModelHooks = {},
  fallbackModel: () => LanguageModelV3 = () =>
    gateway.languageModel(GATEWAY_FALLBACK_MODEL),
  secondaryModels: () => SecondaryModel[] = configuredSecondaryModels
): LanguageModelMiddleware {
  const admits = (id: string) =>
    !hooks.admittedModels || hooks.admittedModels.includes(id);
  const canFallBack =
    modelId !== GATEWAY_FALLBACK_MODEL && admits(GATEWAY_FALLBACK_MODEL);
  const report = (to: string, mode: string, error: unknown) => {
    const reason = fallbackReason(error);
    // Not silent any more: the swap is logged and reported to the request, which shows the
    // user the model that really answered.
    console.warn("AI Gateway model unavailable, falling back", {
      requested: modelId,
      fallback: to,
      mode,
    });
    hooks.onFallback?.({ from: modelId, to, reason });
  };
  const switchable = (error: unknown) =>
    isUnavailableModelError(error) ||
    isRateLimitedModelError(error) ||
    isTransientProviderError(error);

  async function run<R>(
    mode: "stream" | "generate",
    first: () => PromiseLike<R>,
    sameModel: (params: never) => PromiseLike<R>,
    call: (model: LanguageModelV3, params: never) => PromiseLike<R>,
    params: Record<string, unknown>
  ): Promise<R> {
    const signal = params.abortSignal as AbortSignal | undefined;
    // A cancelled or timed-out request never starts another model: the deadline and the cost
    // limit both depend on the chain stopping the moment the caller gave up.
    const stopIfTerminal = (error: unknown) => {
      if (signal?.aborted || isAbortError(error)) {
        throw error;
      }
      if (isBillingRefusal(error)) {
        // Do not pass a retryable SDK wrapper or provider response to the caller.
        throw Object.assign(
          new Error("Provider billing refused the request."),
          {
            statusCode: 402,
            isRetryable: false,
          }
        );
      }
    };
    let error: unknown;
    try {
      return await first();
    } catch (caught) {
      error = caught;
    }
    stopIfTerminal(error);
    const prompt = params.prompt as Parameters<typeof dropAllReasoning>[0];
    if (isHistoryShapeError(error) && Array.isArray(prompt)) {
      // One retry on the same model with a history every provider accepts.
      console.warn(
        "Model rejected the conversation history, retrying once cleaned",
        { model: modelId, mode }
      );
      try {
        return await sameModel({
          ...params,
          prompt: dropAllReasoning(openAIToolHistory(prompt, modelId)),
        } as never);
      } catch (caught) {
        error = caught;
      }
      stopIfTerminal(error);
    }
    if (!switchable(error)) {
      throw error;
    }
    let last = error;
    const chain: { id: string; model: () => LanguageModelV3 }[] = [];
    if (canFallBack) {
      chain.push({ id: GATEWAY_FALLBACK_MODEL, model: fallbackModel });
    }
    for (const secondary of secondaryModels()) {
      if (secondary.id !== modelId && admits(secondary.id)) {
        chain.push(secondary);
      }
    }
    for (const next of chain) {
      if (signal?.aborted) {
        throw last;
      }
      report(next.id, mode, error);
      try {
        return await call(next.model(), {
          ...params,
          // The fallback is a different model: none of the requested model's reasoning applies.
          prompt: dropAllReasoning(
            openAIToolHistory(
              rewriteModelIdentity(prompt ?? [], next.id),
              next.id
            )
          ),
        } as never);
      } catch (caught) {
        stopIfTerminal(caught);
        console.warn("Fallback model also failed", {
          model: next.id,
          mode,
          reason: fallbackReason(caught),
        });
        last = caught;
      }
    }
    throw last;
  }

  return {
    specificationVersion: "v3",
    transformParams: async ({ params }) => {
      if (!modelId.startsWith("openai/") && !modelId.startsWith("groq/")) {
        return params;
      }
      const prompt = toolFreeGptOssHistory(
        dropPriorTurnReasoning(openAIToolHistory(params.prompt, modelId)),
        modelId,
        Boolean(params.tools?.length)
      );
      return prompt === params.prompt ? params : { ...params, prompt };
    },
    wrapStream: async ({ doStream, params, model }) =>
      run(
        "stream",
        doStream,
        (p) => model.doStream(p),
        (next, p) => next.doStream(p),
        params as never
      ),
    wrapGenerate: async ({ doGenerate, params, model }) =>
      run(
        "generate",
        doGenerate,
        (p) => model.doGenerate(p),
        (next, p) => next.doGenerate(p),
        params as never
      ),
  };
}

function gatewayModel(modelId: string, hooks: LanguageModelHooks = {}) {
  return wrapLanguageModel({
    model: gateway.languageModel(modelId),
    middleware: restrictedModelFallbackMiddleware(modelId, hooks),
  });
}

/**
 * Where a request for `modelId` is actually sent, decided by the same rules as getLanguageModel.
 * `expected` is the model that will answer unless the gateway falls back at request time; the
 * request reports the fallback separately when it happens.
 */
export function describeModelRoute(
  modelId: string,
  admittedModels?: readonly string[]
): {
  provider: "gateway" | "groq" | "google-direct" | "test";
  expected: string;
} {
  if (isTestEnvironment) {
    return { provider: "test", expected: modelId };
  }
  const groqModelId = GROQ_MODELS[modelId];
  if (groqModelId) {
    return {
      provider: groqWithKey ? "groq" : "gateway",
      expected: groqModelId,
    };
  }
  if (USE_GROQ && groqWithKey) {
    return { provider: "groq", expected: GROQ_DEFAULT_MODEL };
  }
  const isReasoningModel =
    modelId.endsWith("-thinking") ||
    (modelId.includes("reasoning") && !modelId.includes("non-reasoning"));
  if (USE_DIRECT_GOOGLE) {
    return {
      provider: "google-direct",
      expected: admittedModels
        ? modelId
        : `google/${isReasoningModel ? DIRECT_MODEL_REASONING : DIRECT_MODEL}`,
    };
  }
  return {
    provider: "gateway",
    expected: isReasoningModel
      ? modelId.replace(THINKING_SUFFIX_REGEX, "")
      : modelId,
  };
}

export const myProvider = isTestEnvironment
  ? (() => {
      const {
        artifactModel,
        chatModel,
        reasoningModel,
        titleModel,
      } = require("./models.mock");
      return customProvider({
        languageModels: {
          "chat-model": chatModel,
          "chat-model-reasoning": reasoningModel,
          "title-model": titleModel,
          "artifact-model": artifactModel,
        },
      });
    })()
  : null;

const GOOGLE_REQUEST_TIMEOUT_MS = 45_000;

const googleWithKey = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY,
  fetch: (input, init) => {
    const timeout = AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeout])
      : timeout;
    return fetch(input, { ...init, signal });
  },
});

export function getLanguageModel(
  modelId: string,
  hooks: LanguageModelHooks = {}
) {
  assertQwenGatewayAccess(modelId);
  if (
    hooks.admittedModels &&
    !(hooks.admittedModels.includes(modelId) && canServeExactModel(modelId))
  ) {
    throw new Error("Model is not admitted for this request");
  }
  if (isTestEnvironment && myProvider) {
    // The mock registry only knows its own aliases, while every request names a
    // real model id (the UI default is openai/gpt-4.1-mini). Without this, every
    // test-mode chat turn failed with NoSuchModelError, so no end-to-end test
    // could ever observe a successful reply being stored.
    try {
      return myProvider.languageModel(modelId);
    } catch {
      return myProvider.languageModel(
        modelId.endsWith("-thinking") ? "chat-model-reasoning" : "chat-model"
      );
    }
  }

  const groqModelId = GROQ_MODELS[modelId];
  if (groqModelId) {
    if (groqWithKey) {
      // Direct Groq gets the same history cleaning and the same fallback chain as the gateway.
      return wrapLanguageModel({
        model: groqWithKey(groqModelId),
        middleware: restrictedModelFallbackMiddleware(modelId, hooks),
      });
    }
    // The same open model on the gateway; the route reports it under its gateway id.
    if (GATEWAY_SERVES) {
      return gatewayModel(groqModelId, hooks);
    }
    throw new Error(
      `Model ${modelId} needs GROQ_API_KEY or the AI Gateway, and neither is configured`
    );
  }
  // A "groq/..." id that is not in the map must fail loudly. Falling back here would let a
  // typo answer with a different model while the UI still claims the requested one.
  if (modelId.startsWith("groq/")) {
    throw new Error(`Unknown Groq model: ${modelId}`);
  }

  // Nothing else configured: answer through Groq rather than reporting the model service
  // as unavailable. If Groq is not configured either, fall through and let the existing
  // gateway path raise its own error.
  if (USE_GROQ && groqWithKey) {
    return groqWithKey(GROQ_DEFAULT_MODEL);
  }

  const isReasoningModel =
    modelId.endsWith("-thinking") ||
    (modelId.includes("reasoning") && !modelId.includes("non-reasoning"));

  if (USE_DIRECT_GOOGLE) {
    if (hooks.admittedModels) {
      return googleWithKey(modelId.slice("google/".length));
    }
    const direct = isReasoningModel
      ? googleWithKey(DIRECT_MODEL_REASONING)
      : googleWithKey(DIRECT_MODEL);
    return isReasoningModel
      ? wrapLanguageModel({
          model: direct,
          middleware: extractReasoningMiddleware({ tagName: "thinking" }),
        })
      : direct;
  }

  if (isReasoningModel) {
    const gatewayModelId = modelId.replace(THINKING_SUFFIX_REGEX, "");

    return wrapLanguageModel({
      model: gatewayModel(gatewayModelId, hooks),
      middleware: extractReasoningMiddleware({ tagName: "thinking" }),
    });
  }

  return gatewayModel(modelId, hooks);
}

export function getTitleModel() {
  if (isTestEnvironment && myProvider) {
    return myProvider.languageModel("title-model");
  }
  if (USE_GROQ && groqWithKey) {
    return groqWithKey(GROQ_DEFAULT_MODEL);
  }
  if (USE_DIRECT_GOOGLE) {
    return googleWithKey("gemini-flash-lite-latest");
  }
  return gatewayModel("google/gemini-2.5-flash-lite");
}

export function getArtifactModel() {
  if (isTestEnvironment && myProvider) {
    return myProvider.languageModel("artifact-model");
  }
  if (USE_GROQ && groqWithKey) {
    return groqWithKey(GROQ_DEFAULT_MODEL);
  }
  if (USE_DIRECT_GOOGLE) {
    return googleWithKey(DIRECT_MODEL);
  }
  return gatewayModel(ARTIFACT_GATEWAY_MODEL);
}

/**
 * The model that writes documents, sheets and code through the gateway. It was
 * anthropic/claude-haiku-4.5, which this account's gateway refuses (production 2026-11-29,
 * preview 2026-12-02): the chat route already substitutes it, but every createDocument and
 * updateDocument failed outright. A refused model is never used here.
 */
export const ARTIFACT_GATEWAY_MODEL = GATEWAY_FALLBACK_MODEL;
