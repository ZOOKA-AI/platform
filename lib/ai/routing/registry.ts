/**
 * What each selectable model can do and costs, from the Vercel AI Gateway catalog
 * (https://ai-gateway.vercel.sh/v1/models), read on 2026-11-28.
 *
 * `listed: false` means the gateway no longer publishes that id: a request for it fails and the
 * fallback answers instead, which is how the chat could show one model while another replied.
 * The router never picks an unlisted model, and the model picker hides it.
 *
 * Prices are USD per million tokens. Groq ids are served by Groq directly (free tier when
 * GROQ_API_KEY is set); the gateway price of the same open model is kept as an upper bound.
 * `quality` is a declared tier, not a measured score: no quality benchmark exists in this repo yet.
 */
export type ModelTier = "economy" | "fast" | "balanced" | "powerful";

export type RegistryModel = {
  id: string;
  provider: string;
  listed: boolean;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  contextWindow: number | null;
  inUsdPerMTok: number | null;
  outUsdPerMTok: number | null;
  tier: ModelTier;
  /** 1 (basic) to 5 (strongest), declared. */
  quality: number;
  /** Needs a paid plan (same list as paidModelIds). */
  paid: boolean;
  /**
   * Whether this deployment's AI Gateway account may call the model. The account is on the
   * gateway's free tier: on 2026-11-29 production returned "Free tier users do not have access
   * to this model" for anthropic/claude-haiku-4.5, while gemini-2.5-flash-lite and gpt-4.1-mini
   * answered. "denied" is never routed to; set it back to "unknown" once gateway credits exist.
   */
  gatewayAccess?: "verified" | "denied" | "unknown";
};

export const REGISTRY_SNAPSHOT_DATE = "2026-11-28";

export const MODEL_REGISTRY: RegistryModel[] = [
  { id: "google/gemini-2.5-flash-lite", provider: "google", listed: true, tools: true, vision: true, reasoning: true, contextWindow: 1_048_576, inUsdPerMTok: 0.1, outUsdPerMTok: 0.4, tier: "economy", quality: 2, paid: false, gatewayAccess: "verified" },
  { id: "openai/gpt-4.1-mini", provider: "openai", listed: true, tools: true, vision: true, reasoning: false, contextWindow: 1_047_576, inUsdPerMTok: 0.4, outUsdPerMTok: 1.6, tier: "fast", quality: 3, paid: false, gatewayAccess: "verified" },
  { id: "anthropic/claude-haiku-4.5", provider: "anthropic", listed: true, tools: true, vision: true, reasoning: true, contextWindow: 200_000, inUsdPerMTok: 1, outUsdPerMTok: 5, tier: "balanced", quality: 4, paid: false, gatewayAccess: "denied" },
  { id: "openai/gpt-5-mini", provider: "openai", listed: true, tools: true, vision: true, reasoning: true, contextWindow: 400_000, inUsdPerMTok: 0.25, outUsdPerMTok: 2, tier: "powerful", quality: 4, paid: true },
  { id: "groq/gpt-oss-120b", provider: "groq", listed: true, tools: true, vision: false, reasoning: true, contextWindow: 131_072, inUsdPerMTok: 0.1, outUsdPerMTok: 0.5, tier: "economy", quality: 3, paid: false },
  { id: "groq/gpt-oss-20b", provider: "groq", listed: true, tools: true, vision: false, reasoning: true, contextWindow: 131_072, inUsdPerMTok: 0.03, outUsdPerMTok: 0.14, tier: "economy", quality: 2, paid: false },
  { id: "google/gemini-3-pro-preview", provider: "google", listed: false, tools: true, vision: true, reasoning: true, contextWindow: null, inUsdPerMTok: null, outUsdPerMTok: null, tier: "powerful", quality: 5, paid: true },
  { id: "xai/grok-4.1-fast-non-reasoning", provider: "xai", listed: false, tools: true, vision: false, reasoning: false, contextWindow: null, inUsdPerMTok: null, outUsdPerMTok: null, tier: "fast", quality: 3, paid: false },
  { id: "anthropic/claude-3.7-sonnet-thinking", provider: "anthropic", listed: false, tools: false, vision: true, reasoning: true, contextWindow: null, inUsdPerMTok: null, outUsdPerMTok: null, tier: "powerful", quality: 4, paid: true },
  { id: "xai/grok-code-fast-1-thinking", provider: "xai", listed: false, tools: false, vision: false, reasoning: true, contextWindow: null, inUsdPerMTok: null, outUsdPerMTok: null, tier: "balanced", quality: 3, paid: true },
];

export function registryModel(id: string): RegistryModel | undefined {
  return MODEL_REGISTRY.find((model) => model.id === id);
}

/**
 * Ids this deployment's AI Gateway account refuses (gatewayAccess "denied", verified against
 * production logs). A request to one always fails, then falls over to the fallback model on every
 * step, so the chat route substitutes before the call and the picker shows it as unavailable.
 */
export function gatewayDeniedModelIds(): string[] {
  return MODEL_REGISTRY.filter((model) => model.gatewayAccess === "denied").map((model) => model.id);
}

/** Selectable ids the gateway no longer serves. */
export function delistedModelIds(): string[] {
  return MODEL_REGISTRY.filter((model) => !model.listed).map((model) => model.id);
}

/** Catalog price estimate in USD for valid token counts and a known price. */
export function costUsd(modelId: string, inputTokens: number, outputTokens: number): number | null {
  if (
    !Number.isSafeInteger(inputTokens) || inputTokens < 0 ||
    !Number.isSafeInteger(outputTokens) || outputTokens < 0
  ) {
    return null;
  }
  const model = registryModel(modelId);
  if (!model || model.inUsdPerMTok === null || model.outUsdPerMTok === null ||
      model.inUsdPerMTok < 0 || model.outUsdPerMTok < 0) return null;
  const estimate = (inputTokens * model.inUsdPerMTok + outputTokens * model.outUsdPerMTok) / 1_000_000;
  return Number.isFinite(estimate) ? estimate : null;
}
