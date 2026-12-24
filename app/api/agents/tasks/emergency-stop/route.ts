import { and, eq, inArray, like, sql } from "drizzle-orm";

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
import {
  EMERGENCY_EVIDENCE_PREFIX,
  EMERGENCY_RESUME,
  EMERGENCY_STOP,
  emergencyMarker,
  recordEmergency,
} from "@/lib/agents/emergency";
import { db } from "@/lib/db/queries";
import { agentTask } from "@/lib/db/schema";

/**
 * Stop or resume all agent work in the caller's own workspace.
 *
 * `stop` blocks every pending and in-progress task and records why. `resume` returns only the tasks
 * this switch blocked, untouched by anything else, and clears the marker. Nothing is deleted and no
 * identity is changed, so the platform keeps running for customers while agents are frozen.
 */
async function POSTHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (!canManage(caller)) {
    return forbidden("owner_or_admin_required");
  }

  let payload: { action?: unknown; reason?: unknown } = {};
  try {
    payload = (await request.json()) as { action?: unknown; reason?: unknown };
  } catch {
    payload = {};
  }

  const action = payload.action;
  if (action !== "stop" && action !== "resume") {
    return badRequest("action_must_be_stop_or_resume");
  }

  const reason =
    typeof payload.reason === "string" && payload.reason.trim()
      ? payload.reason.trim().slice(0, 500)
      : "no reason given";

  const organizationId = callerOrganizationId(caller);

  if (action === "stop") {
    // The marker goes first and the task's own evidence is kept after it, so resume can restore it.
    // (coalesce(evidence, marker) left tasks that already had evidence without a marker, and resume
    // then never released them.)
    const marker = emergencyMarker(reason);
    const blocked = await db
      .update(agentTask)
      .set({
        status: "blocked",
        evidence: sql`${marker} || E'\n' || coalesce(${agentTask.evidence}, '')`,
      })
      .where(
        and(
          eq(agentTask.organizationId, organizationId),
          inArray(agentTask.status, ["pending", "in_progress"])
        )
      )
      .returning({ id: agentTask.id });

    await recordEmergency(
      organizationId,
      EMERGENCY_STOP,
      `${reason} — blocked ${blocked.length} task(s) by ${caller.userId}`
    );
    return json({ ok: true, action, blocked: blocked.length, reason });
  }

  const released = await db
    .update(agentTask)
    .set({
      status: "pending",
      ownerAgentId: null,
      claimedAt: null,
      // Drop the marker line and give back whatever evidence the task had before the stop.
      evidence: sql`nullif(substring(${agentTask.evidence} from position(E'\n' in ${agentTask.evidence}) + 1), '')`,
    })
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        eq(agentTask.status, "blocked"),
        like(agentTask.evidence, `${EMERGENCY_EVIDENCE_PREFIX}%`)
      )
    )
    .returning({ id: agentTask.id });

  await recordEmergency(
    organizationId,
    EMERGENCY_RESUME,
    `${reason} — released ${released.length} task(s) by ${caller.userId}`
  );
  return json({ ok: true, action, released: released.length, reason });
}

export const POST = withCommanderTenant(POSTHandler);
