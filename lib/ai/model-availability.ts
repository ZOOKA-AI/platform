/**
 * Which selectable models cannot be served by this deployment's configuration.
 *
 * Pure (reads only the env object it is given) so it can be unit tested and
 * exposed as booleans to the browser. It never returns a key or a key's shape.
 *
 * groq/* ids go to Groq when GROQ_API_KEY is set. Without it they go to the same open
 * model on the AI Gateway (verified on the free tier 2026-12-11), unless the deployment
 * runs on the direct-Google fallback (no gateway key, a Gemini key), where nothing can
 * serve them. That mirrors GATEWAY_SERVES in providers.ts.
 */
export function unavailableModelIds(
  modelIds: readonly string[],
  env: Record<string, string | undefined>
): string[] {
  const groqConfigured = Boolean(env.GROQ_API_KEY?.trim());
  const directGoogleOnly =
    !env.AI_GATEWAY_API_KEY && Boolean(env.GEMINI_API_KEY);
  return modelIds.filter(
    (id) => id.startsWith("groq/") && !groqConfigured && directGoogleOnly
  );
}
