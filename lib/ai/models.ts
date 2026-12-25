// Curated list of top models from Vercel AI Gateway
import { normalizeModelId } from "./model-aliases";
import { QWEN_GATEWAY_MODEL_ID, registryModel } from "./routing/registry";

export const DEFAULT_CHAT_MODEL = "openai/gpt-4.1-mini";

export interface ChatModel {
  id: string;
  name: string;
  provider: string;
  description: string;
}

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
    description: "Economical reasoning and tool use",
  },
  {
    id: "openai/gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    provider: "openai",
    description: "Balanced reasoning and tool use",
  },
  {
    id: "openai/gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    provider: "openai",
    description: "Advanced reasoning for complex tasks",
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
  // Alibaba (catalog entry only; the picker uses the registry's access gate).
  {
    id: QWEN_GATEWAY_MODEL_ID,
    name: "Qwen 3.8 27B",
    provider: "alibaba",
    description: "Gateway model; account access not yet verified",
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

export { LEGACY_MODEL_ALIASES, normalizeModelId } from "./model-aliases";

export function modelSupportsTools(modelId: string) {
  // The registry records tool support per model, from the gateway's own tags.
  const known = registryModel(normalizeModelId(modelId));
  if (known) {
    return known.tools;
  }
  return (
    !modelId.endsWith("-thinking") &&
    !(modelId.includes("reasoning") && !modelId.includes("non-reasoning"))
  );
}

// Group models by provider for UI
export const allowedModelIds = new Set(chatModels.map((m) => m.id));
export const paidModelIds = new Set([
  QWEN_GATEWAY_MODEL_ID,
  "openai/gpt-6-luna",
  "openai/gpt-6.1-terra",
  "openai/gpt-6.2-sol",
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
