import { and, eq, isNull, lt, or } from "drizzle-orm";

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
import { db } from "@/lib/db/queries";
import { agentIdentity, agentTask } from "@/lib/db/schema";
import { taskViewerPredicate } from "@/lib/agents/task-visibility";

/**
 * Failover reaper.
 *
 * A task claimed by an agent that then went quiet would otherwise stay `in_progress` forever, and
 * nothing else is allowed to move it. This route is the only owner-controlled way back: it finds
 * claimed tasks whose owner has not sent a heartbeat inside the window and returns them to the pool.
 *
 * It never deletes a task, never touches a task that is already reported, and never changes an
 * identity. The previous owner is recorded in the decision trail by the caller, not erased.
 *
 * Scoped to the caller's own workspace: an admin of one workspace can never release another
 * workspace's tasks, with or without the tenant connection.
 */
const DEFAULT_STALE_MINUTES = 45;

async function POSTHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (!canManage(caller)) {
    return forbidden("owner_or_admin_required");
  }

  let payload: { staleMinutes?: unknown; apply?: unknown } = {};
  try {
    payload = (await request.json()) as {
      staleMinutes?: unknown;
      apply?: unknown;
    };
  } catch {
    payload = {};
  }

  const minutes =
    typeof payload.staleMinutes === "number" &&
    Number.isFinite(payload.staleMinutes) &&
    payload.staleMinutes > 0
      ? Math.min(Math.floor(payload.staleMinutes), 24 * 60)
      : DEFAULT_STALE_MINUTES;
  const apply = payload.apply === true;
  if (payload.apply !== undefined && typeof payload.apply !== "boolean") {
    return badRequest("apply_must_be_boolean");
  }

  const cutoff = new Date(Date.now() - minutes * 60 * 1000);
  const organizationId = callerOrganizationId(caller);

  // Claimed, not reported, and either the owner is silent past the cutoff or never had a heartbeat.
  const stale = await db
    .select({
      id: agentTask.id,
      title: agentTask.title,
      ownerAgentId: agentTask.ownerAgentId,
      claimedAt: agentTask.claimedAt,
      ownerSlug: agentIdentity.slug,
      lastSeenAt: agentIdentity.lastSeenAt,
    })
    .from(agentTask)
    .leftJoin(agentIdentity, eq(agentTask.ownerAgentId, agentIdentity.id))
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        taskViewerPredicate(caller.userId),
        eq(agentTask.status, "in_progress"),
        isNull(agentTask.reportedAt),
        // Stale means: the owner sent a heartbeat and then went quiet, or the claim itself is old.
        // A null heartbeat is NOT staleness: an agent without the heartbeat scope would otherwise be
        // requeued one second after claiming. The claim age covers that case instead.
        or(
          lt(agentIdentity.lastSeenAt, cutoff),
          lt(agentTask.claimedAt, cutoff)
        )
      )
    )
    .limit(100);

  if (!apply) {
    return json({
      ok: true,
      applied: false,
      staleMinutes: minutes,
      count: stale.length,
      tasks: stale,
    });
  }

  const released: string[] = [];
  for (const task of stale) {
    const updated = await db
      .update(agentTask)
      .set({ status: "pending", ownerAgentId: null, claimedAt: null })
      .where(
        and(
          eq(agentTask.id, task.id),
          eq(agentTask.organizationId, organizationId),
          taskViewerPredicate(caller.userId),
          eq(agentTask.status, "in_progress")
        )
      )
      .returning({ id: agentTask.id });
    if (updated.length > 0) {
      released.push(task.id);
    }
  }

  return json({
    ok: true,
    applied: true,
    staleMinutes: minutes,
    released,
    count: released.length,
  });
}

export const POST = withCommanderTenant(POSTHandler);
