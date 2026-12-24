import { z } from "zod";
import { json, unauthorized } from "@/lib/agents/auth";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { listWorkspaceSkills } from "@/lib/db/skills";
import { validateJson } from "@/lib/validation/api";
import { skillName } from "@/lib/workspace/skills/validation";

const fusionBody = z
  .object({
    skills: z.array(skillName).min(2).max(10),
  })
  .strict()
  .refine(({ skills }) => new Set(skills).size === skills.length, {
    message: "Skills must be unique.",
  });

async function POSTHandler(request: Request) {
  const workspace = await getWorkspaceContext();
  if (!workspace) {
    return unauthorized();
  }

  const parsed = await validateJson(request, fusionBody);
  if (!parsed.ok) {
    return json({ error: "invalid_body", reason: parsed.reason }, 400);
  }

  const skills = await listWorkspaceSkills(workspace.organizationId);
  const enabled = new Set(
    skills.filter((skill) => skill.enabled).map((skill) => skill.name)
  );
  const unavailable = parsed.data.skills.filter((name) => !enabled.has(name));

  // This validates selection only. No instructions are loaded into a model and
  // no tool permissions, approvals, or execution state are created here.
  if (unavailable.length > 0) {
    return json({ error: "skills_unavailable", unavailable }, 422);
  }

  return json({ skills: parsed.data.skills, status: "validated" });
}

export const POST = withRequestTenantHandler(POSTHandler);
