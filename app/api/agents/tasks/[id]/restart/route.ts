import { z } from "zod";

import {
  commandExecutionState,
  describeCommandState,
} from "@/lib/agent/command-outcome";
import {
  badRequest,
  callerOrganizationId,
  canManage,
  forbidden,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { restartTask } from "@/lib/agents/command-center";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import { fields, validateJson } from "@/lib/validation/api";

/**
 * Starts the work of a failed or cancelled task again, as a new task with a fresh attempt budget.
 *
 * Retry re-queues the same task, which the worker stops at its attempt limit once that is spent
 * (a platform check allows one attempt). This keeps the old task and its history untouched and
 * runs the new one at once, reporting its real state.
 *
 * Deliberately not wrapped in withCommanderTenant: the new task must be committed before the
 * worker opens its own tenant transaction, or the worker cannot see the row.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller) return unauthorized();
  // Starting work again is a management action, as retry is.
  if (!canManage(caller)) return forbidden("owner_or_admin_required");

  const { id } = await params;
  const parsedId = fields.uuid.safeParse(id);
  if (!parsedId.success) return badRequest("invalid_body");

  const parsed = await validateJson(
    request,
    z.object({ reason: fields.reason }).strict()
  );
  if (!parsed.ok) return badRequest(parsed.reason);

  const organizationId = callerOrganizationId(caller);
  const result = await withCommanderScope(
    organizationId,
    () =>
      restartTask({
        organizationId,
        taskId: parsedId.data,
        by: caller.userId,
        reason: parsed.data.reason,
      }),
    caller.userId
  );
  if (!result.ok) {
    return json(
      { reason: result.error },
      result.error === "task_not_found" ? 404 : 409
    );
  }

  let ranNow: unknown;
  let taskStatus: string | null = null;
  try {
    const { runOwnedTask, taskStatusAfterRun } = await import(
      "@/lib/agents/run-owned-task"
    );
    try {
      ranNow = await runOwnedTask(organizationId, result.task.id);
    } catch {
      ranNow = { ok: false, error: "run_unavailable" };
    }
    taskStatus = await taskStatusAfterRun(
      organizationId,
      result.task.id,
      ranNow
    ).catch(() => null);
  } catch {
    ranNow = { ok: false, error: "run_unavailable" };
  }
  const execution = commandExecutionState(result.task.id, ranNow, taskStatus);
  return json(
    {
      task: result.task,
      restartedFrom: parsedId.data,
      execution,
      message: describeCommandState(execution),
    },
    201
  );
}
