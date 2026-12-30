import { z } from "zod";
import {
  badRequest,
  callerOrganizationId,
  canManage,
  forbidden,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { cancelTask, getTask } from "@/lib/agents/command-center";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import {
  completedSkillSnapshot,
  parseSkillSnapshot,
} from "@/lib/agents/skill-snapshot";
import { taskAttemptBudget } from "@/lib/agents/task-attempts";
import { buildTaskDetail } from "@/lib/agents/task-detail";
import { executionReport } from "@/lib/agents/worker";
import { fields, validateJson } from "@/lib/validation/api";

/** Read the task in the caller's workspace. Submitted reports in this view are for managers. */
async function GETHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }

  const { id } = await params;
  const parsedId = fields.uuid.safeParse(id);
  if (!parsedId.success) {
    return badRequest("invalid_body");
  }

  const organizationId = callerOrganizationId(caller);
  const task = await getTask({
    organizationId,
    taskId: parsedId.data,
    viewerUserId: caller.kind === "owner" ? caller.userId : null,
  });
  if (!task) {
    // Same answer whether it does not exist or belongs to another workspace.
    return json({ error: "not_found" }, 404);
  }

  const execution = await executionReport(organizationId, parsedId.data);
  const agentReport =
    !execution &&
    canManage(caller) &&
    task.reportedAt &&
    task.evidence &&
    !parseSkillSnapshot(task.evidence)
      ? { evidence: task.evidence, reportedAt: task.reportedAt }
      : null;
  const budget = await taskAttemptBudget({
    organizationId,
    taskId: parsedId.data,
    payload: task.payload,
  });
  const detail = buildTaskDetail(
    {
      ...task,
      agentReport,
      attempts: budget.attempts,
      ...(budget.maxAttempts === null
        ? {}
        : { maxAttempts: budget.maxAttempts }),
    },
    execution
  );
  const skillSnapshot =
    caller.kind === "owner" ? completedSkillSnapshot(task, execution) : null;
  return json(skillSnapshot ? { ...detail, skillSnapshot } : detail);
}

/** Cancelling is a human action, like deciding an approval. */
async function POSTHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (!canManage(caller)) {
    return forbidden("owner_or_admin_required");
  }

  const { id } = await params;
  const parsedId = fields.uuid.safeParse(id);
  if (!parsedId.success) {
    return badRequest("invalid_body");
  }

  const parsed = await validateJson(
    request,
    z.object({ reason: fields.reason }).strict()
  );
  if (!parsed.ok) {
    return badRequest(parsed.reason);
  }

  const task = await cancelTask({
    viewerUserId: caller.userId,
    organizationId: callerOrganizationId(caller),
    taskId: parsedId.data,
    reason: parsed.data.reason,
    by: `owner:${caller.userId.slice(0, 8)}`,
  });

  if (!task) {
    return json({ error: "not_found" }, 404);
  }
  return json({ task });
}

// Runs inside the caller's tenant transaction when TENANT_RLS_ENABLED is on.
export const GET = withCommanderTenant(GETHandler);
export const POST = withCommanderTenant(POSTHandler);
