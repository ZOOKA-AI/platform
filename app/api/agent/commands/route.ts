import {
  commandExecutionState,
  describeCommandState,
} from "@/lib/agent/command-outcome";
import { commandCatalogue, runCommand } from "@/lib/agent/commands";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { ChatbotError } from "@/lib/errors";

/**
 * Command endpoint for the workspace agent.
 *
 * One sentence in, one action out, always scoped to the caller's workspace.
 * Read this together with lib/agent/commands.ts: the catalogue is the
 * contract, and every handler enforces its own minimum role.
 */
// Image inference has a 120-second deadline; leave time to store the result and
// commit its terminal job state, matching the dedicated media-engine route.
export const maxDuration = 180;

export async function GET() {
  const context = await getWorkspaceContext();
  if (!context) {
    return new ChatbotError("forbidden:api").toResponse();
  }

  return Response.json(
    {
      role: context.role,
      commands: commandCatalogue(),
      configured: {
        googleIntegrations: Boolean(
          process.env.GOOGLE_OAUTH_CLIENT_ID ??
            process.env.GOOGLE_DRIVE_CLIENT_ID
        ),
        imageGeneration: Boolean(process.env.AI_GATEWAY_API_KEY),
        blobStorage: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      },
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const context = await getWorkspaceContext();
  if (!context) {
    if (tenantScopeEnabled()) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    return new ChatbotError("forbidden:api").toResponse();
  }

  let payload: { command?: unknown };
  try {
    payload = (await request.json()) as { command?: unknown };
  } catch {
    return new ChatbotError("bad_request:api").toResponse();
  }

  const command =
    typeof payload.command === "string" ? payload.command.trim() : "";
  if (!command || command.length > 2000) {
    return new ChatbotError("bad_request:api").toResponse();
  }

  const { organizationId, user, role } = context;
  // The command orchestrator commits its database phases before external work.
  const { queuedTask, ...result } = await runCommand({
    organizationId,
    userId: user.id,
    role,
    text: command,
  });

  if (result.ok && queuedTask) {
    // Wait for the tenant transaction that inserted the task to commit before
    // opening the worker's transaction, so the worker can see the new row.
    let ranNow: unknown;
    let taskStatus: string | null = null;
    try {
      const { runOwnedTask, taskStatusAfterRun } = await import(
        "@/lib/agents/run-owned-task"
      );
      try {
        ranNow = await runOwnedTask(organizationId, queuedTask.taskId, user.id);
      } catch {
        ranNow = { ok: false, error: "run_unavailable" };
      }
      // Read (and, for a final refusal, settle) the task row so this answer and the
      // task list agree.
      taskStatus = await taskStatusAfterRun(
        organizationId,
        queuedTask.taskId,
        ranNow,
        user.id
      ).catch(() => null);
    } catch {
      ranNow = { ok: false, error: "run_unavailable" };
    }
    // Recording the task is not the same as doing it: report the run's own state,
    // with the failure reason at the top level instead of buried in raw data.
    const execution = commandExecutionState(
      queuedTask.taskId,
      ranNow,
      taskStatus
    );
    result.data = { ...queuedTask, ranNow, execution };
    return Response.json(
      {
        ...result,
        execution,
        // The command's own text promises a report; keep it only while that promise can
        // still be kept. A failed run shows its state and reason alone.
        // The command's own text promises a report. Keep it only while the task is still
        // on its way; once it is done, cancelled or failed, the state speaks for itself.
        message:
          execution.phase === "queued" && !execution.immediateRunFailed
            ? [describeCommandState(execution), result.message]
                .filter(Boolean)
                .join("\n")
            : execution.phase === "running" ||
                execution.phase === "awaiting_approval"
              ? [describeCommandState(execution), result.message]
                  .filter(Boolean)
                  .join("\n")
              : describeCommandState(execution),
      },
      { status: 200, headers: { "cache-control": "no-store" } }
    );
  }

  const status = result.ok
    ? 200
    : result.error === "forbidden_role"
      ? 403
      : result.error === "paid_disabled" ||
          result.error === "inspector_unavailable"
        ? 409
        : result.error === "daily_image_limit"
          ? 429
          : result.error === "image_storage_not_configured"
            ? 503
            : result.error === "command_not_recognized" ||
                result.error === "missing_parameters" ||
                result.error === "invalid_parameters"
              ? 400
              : 502;

  return Response.json(result, {
    status,
    headers: { "cache-control": "no-store" },
  });
}
