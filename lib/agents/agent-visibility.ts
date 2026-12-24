import { INSPECTOR_SLUG_PREFIX } from "@/lib/agents/command-center";

/**
 * Agents the platform runs for itself (the inspector, recovery probes, test and runner
 * identities made while building ZOOKA). They stay in the database and keep working; the
 * Agents page only hides them from the default view so a customer sees their own agents.
 * An owner can still show them.
 */
const SYSTEM_WORDS =
  /\b(probe|test|runner|smoke|inspector|recovery|canary|e2e)\b/i;

export function isSystemAgent(agent: {
  slug: string;
  displayName: string;
  role?: string | null;
}): boolean {
  if (agent.slug.startsWith(INSPECTOR_SLUG_PREFIX)) {
    return true;
  }
  const words = `${agent.slug.replace(/[-_]/g, " ")} ${agent.displayName} ${agent.role ?? ""}`;
  return SYSTEM_WORDS.test(words);
}
