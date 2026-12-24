import { AGENT_TEMPLATES } from "@/lib/agents/agent-templates";

interface RunnableAgent {
  slug: string;
  displayName: string;
  allowedTools?: string[] | null;
  status: string;
}

const READ_FIRST = [
  "workspace_readiness_inspect",
  "connector_catalog",
  "vercel_deployment_inspect",
  "github_repo_inspect",
  "studio_asset_list",
];

/** The template an agent was added from, read from the slug the template gave it. */
export function templateOf(agent: { slug: string }) {
  return AGENT_TEMPLATES.find((template) =>
    agent.slug.startsWith(`${template.id}-`)
  );
}

/**
 * The tool the card's Run button executes. A template agent runs its template's tool; any other
 * agent runs the first read-only tool it holds, else its first tool. An agent with no tools, or
 * a legacy one that was never given any, has nothing to run until it is set up.
 */
export function runToolFor(agent: RunnableAgent): string | null {
  const tools = Array.isArray(agent.allowedTools) ? agent.allowedTools : [];
  if (tools.length === 0) {
    return null;
  }
  const template = templateOf(agent);
  if (template && tools.includes(template.runTool)) {
    return template.runTool;
  }
  return READ_FIRST.find((tool) => tools.includes(tool)) ?? tools[0];
}

/**
 * The queued task's title. The worker picks the tool a task names in its text, and the readiness
 * report takes its label from the title, so the tool id is part of it and the whole stays short.
 */
export function runTaskTitle(agent: RunnableAgent, tool: string): string {
  const head = Array.from(agent.displayName).slice(0, 30).join("").trim();
  return `${head} · ${tool}`.slice(0, 120);
}
