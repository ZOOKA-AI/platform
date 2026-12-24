import { z } from "zod";

import { AGENT_TEMPLATE_IDS } from "@/lib/agents/agent-templates";
import {
  badRequest,
  callerOrganizationId,
  canManage,
  forbidden,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { createAgentFromTemplate } from "@/lib/agents/create-from-template";
import { validateJson } from "@/lib/validation/api";

/** Owner or admin: adds a ready-made agent, with its tools and instructions, in one step. */
async function POSTHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (!canManage(caller)) {
    return forbidden("owner_or_admin_required");
  }

  const parsed = await validateJson(
    request,
    z
      .object({
        templateId: z.enum(AGENT_TEMPLATE_IDS),
        displayName: z.string().trim().min(2).max(120).optional(),
      })
      .strict()
  );
  if (!parsed.ok) {
    return badRequest(parsed.reason);
  }

  const result = await createAgentFromTemplate({
    organizationId: callerOrganizationId(caller),
    templateId: parsed.data.templateId,
    displayName: parsed.data.displayName,
  });
  if (!result.ok) {
    return badRequest(result.error);
  }
  return json(result, 201);
}

// Runs inside the caller's tenant transaction when TENANT_RLS_ENABLED is on.
export const POST = withCommanderTenant(POSTHandler);
