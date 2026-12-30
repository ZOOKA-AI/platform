import { after } from "next/server";
import { z } from "zod";

import { commandExecutionState } from "@/lib/agent/command-outcome";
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
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { fields, validateJson } from "@/lib/validation/api";

/**
 * Starts the work of a failed or cancelled task again, as a new task with a fresh attempt budget.
 *
 * Retry re-queues the same task, which the worker stops at its attempt limit once that is spent
 * (a platform check allows one attempt). This keeps the old task and its history untouched.
 *
 * The new task is written inside the caller's tenant transaction like every Commander route. It
 * is run with after(): once this transaction has committed and the response is sent, the worker
 * opens its own tenant transaction and can see the new row. The task panel then follows the new
 * task's real state.
 */
async function POSTHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  // Starting work again is a management action, as retry is.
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

  const organizationId = callerOrganizationId(caller);
  const result = await restartTask({
    organizationId,
    taskId: parsedId.data,
    // canManage above narrows the caller to an owner, so this is a signed-in human.
    by: caller.kind === "owner" ? caller.userId : "unknown",
    reason: parsed.data.reason,
  });
  if (!result.ok) {
    return json(
      { reason: result.error },
      result.error === "task_not_found" ? 404 : 409
    );
  }

  const newTaskId = result.task.id;
  if (!result.reused) {
    after(async () => {
      const { runOwnedTask, taskStatusAfterRun } = await import(
        "@/lib/agents/run-owned-task"
      );
      let ranNow: unknown;
      try {
        ranNow = await runOwnedTask(
          organizationId,
          newTaskId,
          caller.kind === "owner" ? caller.userId : null
        );
      } catch {
        ranNow = { ok: false, error: "run_unavailable" };
      }
      // Settles a refusal that waiting cannot fix, so the task list shows the same truth.
      await taskStatusAfterRun(
        organizationId,
        newTaskId,
        ranNow,
        caller.kind === "owner" ? caller.userId : null
      ).catch(() => null);
    });
  }

  return json(
    {
      task: result.task,
      restartedFrom: parsedId.data,
      execution: result.reused
        ? null
        : commandExecutionState(newTaskId, undefined),
      message: result.reused
        ? `المهمة الجديدة ${newTaskId} اتعملت بالفعل. تابع حالتها وتقريرها في القائد.`
        : `اتعملت مهمة جديدة ${newTaskId} وبتشتغل دلوقتي. تابع حالتها النهائية وتقريرها في القائد؛ المهمة القديمة فاضلة بسجلها زي ما هي.`,
    },
    202
  );
}

// Runs inside the caller's tenant transaction when TENANT_RLS_ENABLED is on.
export const POST = withCommanderTenant(POSTHandler);
