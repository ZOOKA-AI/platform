/** Canonical ids for saved model choices. Admission is enforced separately. */
export const LEGACY_MODEL_ALIASES: Readonly<Record<string, string>> = {
  // The 2026-12-10 Vercel notice proposes Terra for GPT-5 Mini.
  // ZOOKA intentionally uses Luna to avoid a price increase on saved selections.
  "openai/gpt-5": "openai/gpt-6.2-sol",
  "openai/gpt-5-mini": "openai/gpt-6-luna",
  "openai/gpt-5-nano": "openai/gpt-6-luna",
  "openai/gpt-5-pro": "openai/gpt-6.2-sol",
  "openai/o3": "openai/gpt-6.2-sol",
  "openai/o3-pro": "openai/gpt-6.2-sol",
  "anthropic/claude-haiku-4.5": "anthropic/claude-haiku-5.5",
  "google/gemini-3-pro-preview": "google/gemini-3.1-pro-preview",
  "xai/grok-4.1-fast-non-reasoning": "spacexai/grok-4.20-non-reasoning",
  "anthropic/claude-3.7-sonnet-thinking": "anthropic/claude-sonnet-5.5",
  "xai/grok-code-fast-1-thinking": "spacexai/grok-4.20-reasoning",
};

export function normalizeModelId(modelId: string): string {
  return Object.hasOwn(LEGACY_MODEL_ALIASES, modelId)
    ? LEGACY_MODEL_ALIASES[modelId]
    : modelId;
}

export function isRetiredOpenAISelection(id: string): boolean {
  return id.startsWith("openai/") && normalizeModelId(id) !== id;
}
