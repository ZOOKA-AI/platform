// Curated list of top models from Vercel AI Gateway
import { registryModel } from "./routing/registry";

export const DEFAULT_CHAT_MODEL = "openai/gpt-4.1-mini";

export type ChatModel = {
  id: string;
  name: string;
  provider: string;
  description: string;
};

export const chatModels: ChatModel[] = [
  // Anthropic
  {
    id: "anthropic/claude-haiku-5.5",
    name: "Claude Haiku 5.5",
    provider: "anthropic",
    description: "Fast and affordable, great for everyday tasks",
  },
  // OpenAI
  {
    id: "openai/gpt-4.1-mini",
    name: "GPT-4.1 Mini",
    provider: "openai",
    description: "Fast and cost-effective for simple tasks",
  },
  {
    id: "openai/gpt-6-luna",
    name: "GPT-6 Luna",
    provider: "openai",
    description: "Capable OpenAI model, lower price than GPT-5 Mini",
  },
  // Google
  {
    id: "google/gemini-2.5-flash-lite",
    name: "Gemini 2.5 Flash Lite",
    provider: "google",
    description: "Ultra fast and affordable",
  },
  {
    id: "google/gemini-3.1-pro-preview",
    name: "Gemini 3.1 Pro",
    provider: "google",
    description: "Most capable Google model",
  },
  // Open models: Groq when GROQ_API_KEY is set, otherwise the same model on the AI Gateway.
  {
    id: "groq/gpt-oss-120b",
    name: "GPT-OSS 120B",
    provider: "groq",
    description: "Open model, free tier available",
  },
  {
    id: "groq/gpt-oss-20b",
    name: "GPT-OSS 20B",
    provider: "groq",
    description: "Smaller open model for short answers",
  },
  // xAI
  {
    id: "spacexai/grok-4.20-non-reasoning",
    name: "Grok 4.20 Fast",
    provider: "xai",
    description: "Fast, very long context",
  },
  // Reasoning models (extended thinking)
  {
    id: "anthropic/claude-sonnet-5.5",
    name: "Claude Sonnet 5.5",
    provider: "reasoning",
    description: "Extended thinking for complex problems",
  },
  {
    id: "spacexai/grok-4.20-reasoning",
    name: "Grok 4.20 Reasoning",
    provider: "reasoning",
    description: "Reasoning for code and analysis",
  },
];

/**
 * Ids the picker used to offer that the gateway no longer serves (or that were replaced by a
 * newer, cheaper model of the same family on 2026-12-11). A saved selection or an old chat that
 * still names one is read as its replacement instead of being refused.
 */
export const LEGACY_MODEL_ALIASES: Readonly<Record<string, string>> = {
  "anthropic/claude-haiku-4.5": "anthropic/claude-haiku-5.5",
  // 2026-12-12: Luna costs USD 0.10 / 0.50 per million tokens against 0.25 / 2.00 for GPT-5 Mini,
  // so an old chat or saved pick moves to a cheaper model of the same family (not to Terra, which
  // is USD 1 / 5). It stays a paid-plan model, so the plan check applies to the migrated id too.
  "openai/gpt-5-mini": "openai/gpt-6-luna",
  "google/gemini-3-pro-preview": "google/gemini-3.1-pro-preview",
  "xai/grok-4.1-fast-non-reasoning": "spacexai/grok-4.20-non-reasoning",
  "anthropic/claude-3.7-sonnet-thinking": "anthropic/claude-sonnet-5.5",
  "xai/grok-code-fast-1-thinking": "spacexai/grok-4.20-reasoning",
};

export function normalizeModelId(modelId: string): string {
  return Object.hasOwn(LEGACY_MODEL_ALIASES, modelId) ? LEGACY_MODEL_ALIASES[modelId] : modelId;
}

export function modelSupportsTools(modelId: string) {
  // The registry records tool support per model, from the gateway's own tags.
  const known = registryModel(modelId);
  if (known) return known.tools;
  return (
    !modelId.endsWith("-thinking") &&
    !(modelId.includes("reasoning") && !modelId.includes("non-reasoning"))
  );
}

// Group models by provider for UI
export const allowedModelIds = new Set(chatModels.map((m) => m.id));
export const paidModelIds = new Set([
  "openai/gpt-6-luna",
  "google/gemini-3.1-pro-preview",
  "anthropic/claude-sonnet-5.5",
  "spacexai/grok-4.20-reasoning",
]);

export const modelsByProvider = chatModels.reduce(
  (acc, model) => {
    if (!acc[model.provider]) {
      acc[model.provider] = [];
    }
    acc[model.provider].push(model);
    return acc;
  },
  {} as Record<string, ChatModel[]>
);
