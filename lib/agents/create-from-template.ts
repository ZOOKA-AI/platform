import "server-only";

import { randomBytes } from "node:crypto";

import { getAgentTemplate } from "@/lib/agents/agent-templates";
import { isKnownTool } from "@/lib/agents/agent-tools";
import { registerAgent, updateAgentConfig } from "@/lib/agents/command-center";

export type TemplateAgentResult =
  | {
      ok: true;
      agent: { id: string; slug: string; displayName: string };
      runTool: string;
    }
  | {
      ok: false;
      error: "unknown_template" | "template_tool_missing" | "not_saved";
    };

/**
 * Adds a ready-made agent to a workspace: registers it, then gives it the template's tools and
 * instructions in the same workspace scope. The agent key registerAgent issues is never
 * returned here: a template agent runs inside ZOOKA and needs no key; an owner who wants one
 * for an outside runner issues it with "New key".
 */
export async function createAgentFromTemplate(input: {
  organizationId: string;
  templateId: string;
  displayName?: string | null;
}): Promise<TemplateAgentResult> {
  const template = getAgentTemplate(input.templateId);
  if (!template) {
    return { ok: false, error: "unknown_template" };
  }
  if (
    !template.allowedTools.every(isKnownTool) ||
    !isKnownTool(template.runTool)
  ) {
    return { ok: false, error: "template_tool_missing" };
  }
  const name = (input.displayName?.trim() || template.name.ar).slice(0, 120);
  const slug = `${template.id}-${randomBytes(3).toString("hex")}`;
  const created = await registerAgent({
    organizationId: input.organizationId,
    slug,
    displayName: name.length >= 2 ? name : template.name.en,
    role: template.role,
  });
  const configured = await updateAgentConfig({
    organizationId: input.organizationId,
    agentId: created.agent.id,
    patch: {
      allowedTools: template.allowedTools,
      instructions: template.instructions,
    },
  });
  if (!configured) {
    return { ok: false, error: "not_saved" };
  }
  return {
    ok: true,
    agent: {
      id: created.agent.id,
      slug: created.agent.slug,
      displayName: created.agent.displayName,
    },
    runTool: template.runTool,
  };
}
