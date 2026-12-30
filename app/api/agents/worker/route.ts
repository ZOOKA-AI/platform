import { z } from "zod";
import { admittedStep, admitWorkspaceRun } from "@/lib/agents/admission";
import { agentAllowsTool, toolCatalog } from "@/lib/agents/agent-tools";
import {
  authenticateAgent,
  workerCandidates,
} from "@/lib/agents/command-center";
import { executionReport, runTask } from "@/lib/agents/worker";
import { validateJson } from "@/lib/validation/api";

export const maxDuration = 60;

const bodySchema = z
  .object({
    taskId: z.string().uuid().optional(),
    // Every tool the worker actually implements, so an assigned tool is reachable rather
    // than one being hard-coded and the rest silently unusable.
    tool: z.enum(
      toolCatalog().map((entry) => entry.id) as [string, ...string[]]
    ),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

function reply(body: unknown, status: number) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

// The proxy passes bearer requests through. This handler must validate the
// agent key itself before parsing a task or entering any tenant scope.
async function authorize(request: Request) {
  const agent = await authenticateAgent(request);
  if (!agent) {
    return Response.json(
      { error: "unauthorized" },
      {
        status: 401,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
  return agent;
}

/**
 * Runs at most one task per call.
 *
 * An agent key authenticates the caller, and the organisation comes from that
 * key's identity, never from the body. Omitting `taskId` takes the oldest pending
 * task in the caller's own workspace, so a scheduler can simply call this.
 */
async function POSTHandler(request: Request) {
  const agent = await authorize(request);
  if (agent instanceof Response) {
    return agent;
  }

  const parsed = await validateJson(request, bodySchema);
  if (!parsed.ok) {
    return reply({ error: "invalid_body", detail: parsed.detail }, 400);
  }

  // The agent's own configuration decides what it may run. This is checked before any task
  // is claimed, so a restricted agent cannot pick up work it was never assigned.
  if (
    !agentAllowsTool(
      agent as unknown as { allowedTools?: unknown },
      parsed.data.tool
    )
  ) {
    return reply(
      {
        error: "tool_not_assigned",
        tool: parsed.data.tool,
        detail:
          "This agent's configuration does not include that tool. An owner or admin can assign it.",
      },
      403
    );
  }

  if (
    !Array.isArray(agent.scopes) ||
    !agent.scopes.includes("task:claim") ||
    !agent.scopes.includes("task:report")
  ) {
    return reply({ error: "forbidden" }, 403);
  }
  // Each phase commits independently. The claim lock must end before tool I/O.
  const step = admittedStep(agent.organizationId);
  const { tool, payload } = parsed.data;
  const requestedId = parsed.data.taskId;
  let candidate:
    | Awaited<ReturnType<typeof workerCandidates>>[number]
    | undefined;
  try {
    [candidate] = await step(() => workerCandidates(agent, tool, requestedId));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "task_dispatch_context_unavailable"
    ) {
      return reply({ error: "task_dispatch_context_unavailable" }, 503);
    }
    throw error;
  }
  if (!candidate && requestedId) {
    return reply({ error: "task_unavailable" }, 409);
  }
  if (!candidate) {
    return reply({ ok: true, ran: false, reason: "queue_empty" }, 200);
  }

  const taskId = candidate.id;
  const actorStep = admittedStep(agent.organizationId, candidate.actorUserId);
  const outcome = await runTask(agent, {
    taskId,
    tool,
    payload,
    step: actorStep,
    admission: () => admitWorkspaceRun(agent.organizationId),
  });

  return reply(
    {
      ok: outcome.ok,
      outcome,
      execution: await actorStep(() =>
        executionReport(agent.organizationId, taskId)
      ),
    },
    outcome.ok ? 200 : 409
  );
}

export const POST = POSTHandler;
