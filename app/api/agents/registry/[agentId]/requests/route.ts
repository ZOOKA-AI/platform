import { z } from "zod";
import { runTaskTitle, runToolFor } from "@/lib/agents/agent-run";
import { isKnownTool } from "@/lib/agents/agent-tools";
import { isSystemAgent } from "@/lib/agents/agent-visibility";
import {
  badRequest,
  callerOrganizationId,
  canManage,
  forbidden,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { createTask, listAgents } from "@/lib/agents/command-center";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { fields, validateJson } from "@/lib/validation/api";

interface Params {
  params: Promise<{ agentId: string }>;
}
const Body = z.object({ instruction: fields.body }).strict();
const environment = z.enum(["production", "preview", "development"]);

/**
 * An explicit user request from an agent's workspace card, never from a scanned
 * QR alone. The server resolves the caller and target, not the request body.
 * This only records an approval-gated task; it does not dispatch a worker.
 */
async function POSTHandler(request: Request, context: Params) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (!canManage(caller)) {
    return forbidden("owner_or_admin_required");
  }
  // Existing workspaces may still run without tenant transactions. Do not
  // activate this new write surface until isolation is on.
  if (!tenantScopeEnabled()) {
    return json({ error: "tenant_scope_required" }, 503);
  }
  const { agentId } = await context.params;
  if (!fields.uuid.safeParse(agentId).success) {
    return json({ error: "not_found" }, 404);
  }
  const parsed = await validateJson(request, Body);
  if (!parsed.ok) {
    return badRequest(parsed.reason);
  }
  const organizationId = callerOrganizationId(caller);
  if (await isEmergencyStopped(organizationId)) {
    return forbidden("emergency_stop_active");
  }
  const agent = (await listAgents(organizationId)).find(
    (row) => row.id === agentId && row.organizationId === organizationId
  );
  if (!agent || isSystemAgent(agent)) {
    return json({ error: "not_found" }, 404);
  }
  const targetEnvironment = environment.safeParse(agent.environment);
  const tool = runToolFor(agent);
  if (
    agent.status !== "active" ||
    !targetEnvironment.success ||
    !tool ||
    !isKnownTool(tool) ||
    !agent.allowedTools?.includes(tool)
  ) {
    return json({ error: "agent_not_ready" }, 409);
  }
  const task = await createTask({
    organizationId,
    ownerAgentId: agent.id,
    instruction: parsed.data.instruction,
    title: runTaskTitle(agent, tool),
    environment: targetEnvironment.data,
    // A caller cannot supply this value or choose a more privileged tool.
    approvalRequired: true,
    payload: { tool },
    createdBy: `owner:${caller.userId.slice(0, 8)}`,
  });
  return json({ taskId: task.id, status: "queued_for_approval" }, 201);
}

export const POST = withCommanderTenant(POSTHandler);
