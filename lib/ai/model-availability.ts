/**
 * Which selectable models cannot be served exactly by this deployment's
 * provider configuration. This mirrors the routing precedence in providers.ts.
 *
 * Pure: the caller supplies the environment, and only model IDs are returned.
 * This is not proof of account access: credit, health and plan checks are separate.
 */
export function unavailableModelIds(
  modelIds: readonly string[],
  env: Record<string, string | undefined>
): string[] {
  const groqConfigured = Boolean(env.GROQ_API_KEY?.trim());
  const directGoogle =
    !env.AI_GATEWAY_API_KEY && Boolean(env.GEMINI_API_KEY);
  const groqOnly =
    !env.AI_GATEWAY_API_KEY &&
    !env.GEMINI_API_KEY?.trim() &&
    groqConfigured;

  return modelIds.filter((id) => {
    if (id.startsWith("groq/")) {
      return !groqConfigured && directGoogle;
    }
    if (groqOnly) {
      return true;
    }
    return directGoogle && !id.startsWith("google/");
  });
}
