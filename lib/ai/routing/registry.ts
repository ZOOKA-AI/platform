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
import { gatewayCreditActive } from "./gateway-credit";

export type ModelTier = "economy" | "fast" | "balanced" | "powerful";

export interface RegistryModel {
  id: string;
  provider: string;
  listed: boolean;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  contextWindow: number | null;
  inUsdPerMTok: number | null;
  outUsdPerMTok: number | null;
  /** Standard service tier, no cache discount; applies at the catalog's input-token threshold. */
  longContextPricing?: {
    fromInputTokens: number;
    inUsdPerMTok: number;
    outUsdPerMTok: number;
  };
  tier: ModelTier;
  /** 1 (basic) to 5 (strongest), declared. */
  quality: number;
  /** Needs a paid plan (same list as paidModelIds). */
  paid: boolean;
  /**
   * A verified model answered on the free tier. A credit model requires
   * an active credit signal, which alone cannot establish per-model access.
   */
  gatewayAccess: "verified" | "credit";
  /** Block all execution pending independent verification for this model. */
  awaitingAccessVerification?: boolean;
}

export const REGISTRY_SNAPSHOT_DATE = "2026-12-11";

/** Cataloged at the gateway; account access remains unverified. */
export const QWEN_GATEWAY_MODEL_ID = "alibaba/qwen3.8-27b";

export const MODEL_REGISTRY: RegistryModel[] = [
  // Gateway catalog checked 2026-12-25; the six listed endpoints have
  // different rates and context limits. The upper price and minimum context
  // below are conservative catalog estimates, not a free-tier/access proof.
  {
    id: QWEN_GATEWAY_MODEL_ID,
    provider: "alibaba",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 131_072,
    inUsdPerMTok: 0.99,
    outUsdPerMTok: 3,
    tier: "balanced",
    quality: 3,
    paid: true,
    gatewayAccess: "credit",
    awaitingAccessVerification: true,
  },
  {
    id: "google/gemini-2.5-flash-lite",
    provider: "google",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_048_576,
    inUsdPerMTok: 0.1,
    outUsdPerMTok: 0.4,
    tier: "economy",
    quality: 2,
    paid: false,
    gatewayAccess: "verified",
  },
  {
    id: "openai/gpt-4.1-mini",
    provider: "openai",
    listed: true,
    tools: true,
    vision: true,
    reasoning: false,
    contextWindow: 1_047_576,
    inUsdPerMTok: 0.4,
    outUsdPerMTok: 1.6,
    tier: "fast",
    quality: 3,
    paid: false,
    gatewayAccess: "verified",
  },
  // Catalog rates from 2026-12-12. Account access has not been verified.
  {
    id: "openai/gpt-6-luna",
    provider: "openai",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_050_000,
    inUsdPerMTok: 0.1,
    outUsdPerMTok: 0.5,
    longContextPricing: {
      fromInputTokens: 272_001,
      inUsdPerMTok: 0.2,
      outUsdPerMTok: 0.75,
    },
    tier: "economy",
    quality: 2,
    paid: true,
    gatewayAccess: "credit",
    awaitingAccessVerification: true,
  },
  {
    id: "openai/gpt-6.1-terra",
    provider: "openai",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_050_000,
    inUsdPerMTok: 1,
    outUsdPerMTok: 5,
    longContextPricing: {
      fromInputTokens: 272_001,
      inUsdPerMTok: 2,
      outUsdPerMTok: 7.5,
    },
    tier: "balanced",
    quality: 4,
    paid: true,
    gatewayAccess: "credit",
    awaitingAccessVerification: true,
  },
  {
    id: "openai/gpt-6.2-sol",
    provider: "openai",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_050_000,
    inUsdPerMTok: 2,
    outUsdPerMTok: 10,
    longContextPricing: {
      fromInputTokens: 272_001,
      inUsdPerMTok: 4,
      outUsdPerMTok: 15,
    },
    tier: "powerful",
    quality: 5,
    paid: true,
    gatewayAccess: "credit",
    awaitingAccessVerification: true,
  },
  // groq/* ids go to Groq when GROQ_API_KEY is set, otherwise to the same open model on the gateway.
  {
    id: "groq/gpt-oss-120b",
    provider: "groq",
    listed: true,
    tools: true,
    vision: false,
    reasoning: true,
    contextWindow: 131_072,
    inUsdPerMTok: 0.1,
    outUsdPerMTok: 0.5,
    tier: "economy",
    quality: 3,
    paid: false,
    gatewayAccess: "verified",
  },
  {
    id: "groq/gpt-oss-20b",
    provider: "groq",
    listed: true,
    tools: true,
    vision: false,
    reasoning: true,
    contextWindow: 131_072,
    inUsdPerMTok: 0.03,
    outUsdPerMTok: 0.14,
    tier: "economy",
    quality: 2,
    paid: false,
    gatewayAccess: "verified",
  },
  {
    id: "anthropic/claude-haiku-5.5",
    provider: "anthropic",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_000_000,
    inUsdPerMTok: 0.1,
    outUsdPerMTok: 0.5,
    tier: "balanced",
    quality: 4,
    paid: false,
    gatewayAccess: "credit",
  },
  {
    id: "spacexai/grok-4.20-non-reasoning",
    provider: "xai",
    listed: true,
    tools: true,
    vision: true,
    reasoning: false,
    contextWindow: 2_000_000,
    inUsdPerMTok: 1.25,
    outUsdPerMTok: 2.5,
    tier: "fast",
    quality: 4,
    paid: false,
    gatewayAccess: "credit",
  },
  {
    id: "google/gemini-3.1-pro-preview",
    provider: "google",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_000_000,
    inUsdPerMTok: 2,
    outUsdPerMTok: 12,
    tier: "powerful",
    quality: 5,
    paid: true,
    gatewayAccess: "credit",
  },
  {
    id: "anthropic/claude-sonnet-5.5",
    provider: "anthropic",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 1_000_000,
    inUsdPerMTok: 2,
    outUsdPerMTok: 10,
    tier: "powerful",
    quality: 5,
    paid: true,
    gatewayAccess: "credit",
  },
  {
    id: "spacexai/grok-4.20-reasoning",
    provider: "xai",
    listed: true,
    tools: true,
    vision: true,
    reasoning: true,
    contextWindow: 2_000_000,
    inUsdPerMTok: 1.25,
    outUsdPerMTok: 2.5,
    tier: "balanced",
    quality: 4,
    paid: true,
    gatewayAccess: "credit",
  },
];

export function registryModel(id: string): RegistryModel | undefined {
  return MODEL_REGISTRY.find((model) => model.id === id);
}

/**
 * Defense in depth for the newly catalogued Qwen model. Explicit account
 * verification is required before the factory can construct this model; missing
 * or stale registry metadata must not enable it. Other model paths keep their
 * existing admission checks.
 */
export function assertQwenGatewayAccess(modelId: string): void {
  if (
    modelId === QWEN_GATEWAY_MODEL_ID &&
    registryModel(modelId)?.awaitingAccessVerification !== false
  ) {
    throw new Error("Qwen gateway model access unverified");
  }
}

/** A generic credit probe never establishes access to unverified models. */
export function gatewayDeniedModelIds(): string[] {
  const hasCredit = gatewayCreditActive();
  return MODEL_REGISTRY.filter(
    (model) =>
      model.awaitingAccessVerification ||
      (model.gatewayAccess === "credit" && !hasCredit)
  ).map((model) => model.id);
}

/** Selectable ids the gateway no longer serves. */
export function delistedModelIds(): string[] {
  return MODEL_REGISTRY.filter((model) => !model.listed).map(
    (model) => model.id
  );
}

/** Catalog price estimate in USD for valid token counts and a known price. */
export function costUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number | null {
  if (
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  ) {
    return null;
  }
  const model = registryModel(modelId);
  if (
    !model ||
    model.inUsdPerMTok === null ||
    model.outUsdPerMTok === null ||
    model.inUsdPerMTok < 0 ||
    model.outUsdPerMTok < 0
  ) {
    return null;
  }
  const tier = model.longContextPricing;
  const longContext = tier && inputTokens >= tier.fromInputTokens;
  const inputPrice = longContext ? tier.inUsdPerMTok : model.inUsdPerMTok;
  const outputPrice = longContext ? tier.outUsdPerMTok : model.outUsdPerMTok;
  if (inputPrice < 0 || outputPrice < 0) {
    return null;
  }
  const estimate =
    (inputTokens * inputPrice + outputTokens * outputPrice) / 1_000_000;
  return Number.isFinite(estimate) ? estimate : null;
}
