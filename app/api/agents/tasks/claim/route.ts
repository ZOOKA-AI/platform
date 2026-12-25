import { z } from "zod";
import {
  badRequest,
  forbidden,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { claimTask, hasScope } from "@/lib/agents/command-center";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import { fields, validateJson } from "@/lib/validation/api";

async function POSTHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (caller.kind !== "agent") {
    return forbidden("agent_key_required");
  }
  if (!hasScope(caller.agent, "task:claim")) {
    return forbidden("missing_scope:task:claim");
  }
  if (await isEmergencyStopped(caller.agent.organizationId)) {
    return forbidden("emergency_stop_active");
  }

  const parsed = await validateJson(
    request,
    z.object({ taskId: fields.uuid }).strict()
  );
  if (!parsed.ok) {
    return badRequest(parsed.reason);
  }
  const { taskId } = parsed.data;

  // Shared agent keys have no human owner; personal tasks use the trusted
  // worker dispatcher, which returns status without exposing account evidence.
  const result = await claimTask(caller.agent, taskId, null);
  return json(result, result.ok ? 200 : 409);
}

// Runs inside the caller's tenant transaction when TENANT_RLS_ENABLED is on.
export const POST = withCommanderTenant(POSTHandler);
