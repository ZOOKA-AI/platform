import { z } from "zod";

import { agentAllowsTool, toolCatalog } from "@/lib/agents/agent-tools";
import { authenticateAgent, nextTaskDispatchMetadata } from "@/lib/agents/command-center";
import { runTask } from "@/lib/agents/worker";
import { validateJson } from "@/lib/validation/api";

export const maxDuration = 60;

const bodySchema = z
  .object({
    taskId: z.string().uuid().optional(),
    // Every tool the worker actually implements, so an assigned tool is reachable rather
    // than one being hard-coded and the rest silently unusable.
    tool: z.enum(toolCatalog().map((entry) => entry.id) as [string, ...string[]]),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Runs at most one task per call.
 *
 * An agent key authenticates the caller, and the organisation comes from that
 * key's identity, never from the body. Omitting `taskId` takes the oldest pending
 * task in the caller's own workspace, so a scheduler can simply call this.
 */
async function POSTHandler(request: Request) {
  const agent = await authenticateAgent(request);
  if (!agent) return reply({ error: "unauthorized" }, 401);

  const parsed = await validateJson(request, bodySchema);
  if (!parsed.ok) return reply({ error: "invalid_body", detail: parsed.detail }, 400);

  // The agent's own configuration decides what it may run. This is checked before any task
  // is claimed, so a restricted agent cannot pick up work it was never assigned.
  if (!agentAllowsTool(agent as unknown as { allowedTools?: unknown }, parsed.data.tool)) {
    return reply(
      {
        error: "tool_not_assigned",
        tool: parsed.data.tool,
        detail: "This agent's configuration does not include that tool. An owner or admin can assign it.",
      },
      403
    );
  }

  let taskId = parsed.data.taskId;
  if (!taskId) {
    const next = await nextTaskDispatchMetadata({ organizationId: agent.organizationId, agentId: agent.id });
    if (!next) return reply({ ok: true, ran: false, reason: "queue_empty" }, 200);
    taskId = next.id;
  }

  const outcome = await runTask(agent as never, {
    taskId,
    tool: parsed.data.tool,
    payload: parsed.data.payload,
  });

  return reply(
    {
      ok: outcome.ok,
      // Shared agent keys may drive the approved task but do not receive its
      // private account evidence. The authenticated actor reads that separately.
      outcome: {
        ok: outcome.ok, taskId: outcome.taskId, executionId: outcome.executionId,
        status: outcome.status, tool: outcome.tool, error: outcome.error,
      },
    },
    outcome.ok ? 200 : 409
  );
}

// Dispatch unscoped; the runner commits claim/approval/credential phases independently.
export const POST = POSTHandler;
