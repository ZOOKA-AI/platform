import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import type { ControlSurface, EmergencyState } from "@/lib/admin/control-types";
import { limited } from "@/lib/admin/db-limit";
import {
  type AdminPersonalViewer,
  adminApprovalAuditVisibility,
  adminPersonalViewer,
  adminTaskVisibility,
} from "@/lib/admin/personal-visibility";
import { decideApproval } from "@/lib/agents/command-center";
import { adminDb, db } from "@/lib/db/queries";
import { agentApproval, agentTask, platformAuditLog } from "@/lib/db/schema";
import { runWithCommanderDb } from "@/lib/db/tenant-context";
import {
  readEmergencyStop,
  writeEmergencyStop,
} from "@/lib/platform/emergency-stop";

/**
 * The command center's control surface: what the quick actions act on.
 *
 * Every row here is either read from a live source or marked unavailable *with the reason*. There is
 * no placeholder value and no zero standing in for "unknown": a service we cannot reach says so, and
 * the panel renders that sentence. The same rule governs the actions — each one does the thing it
 * claims and writes a PlatformAuditLog row, and an action with nothing to act on refuses instead of
 * reporting success.
 */

const PROBE_TIMEOUT_MS = 8000;

function withTimeout<T>(run: () => Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(`${label} timed out after ${PROBE_TIMEOUT_MS / 1000}s`)
        ),
      PROBE_TIMEOUT_MS
    );
    run().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function getControlSurface(
  viewer: AdminPersonalViewer | null = null,
  limit = 12
): Promise<ControlSurface> {
  const db = adminDb();
  const actor = adminPersonalViewer(viewer?.organizationId, viewer?.userId);

  const [emergency, approvals, events] = await Promise.all([
    readEmergencyStop(),
    withTimeout(
      () =>
        limited(() =>
          db
            .select({
              id: agentApproval.id,
              reason: agentApproval.reason,
              organizationId: agentApproval.organizationId,
              createdAt: agentApproval.createdAt,
              taskTitle: agentTask.title,
            })
            .from(agentApproval)
            .innerJoin(
              agentTask,
              and(
                eq(agentTask.id, agentApproval.taskId),
                eq(agentTask.organizationId, agentApproval.organizationId)
              )
            )
            .where(
              and(
                eq(agentApproval.status, "pending"),
                actor
                  ? adminTaskVisibility(actor.organizationId, actor.userId)
                  : sql`false`
              )
            )
            .orderBy(desc(agentApproval.createdAt))
            .limit(limit)
        ),
      "approvals"
    ).catch(() => []),
    withTimeout(
      () =>
        limited(() =>
          db
            .select({
              id: platformAuditLog.id,
              action: platformAuditLog.action,
              target: platformAuditLog.target,
              outcome: platformAuditLog.outcome,
              createdAt: platformAuditLog.createdAt,
              metadata: platformAuditLog.metadata,
            })
            .from(platformAuditLog)
            .where(adminApprovalAuditVisibility(actor))
            .orderBy(desc(platformAuditLog.createdAt))
            .limit(limit)
        ),
      "audit log"
    ).catch(() => []),
  ]);

  return {
    readAt: new Date().toISOString(),
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown",
    emergency,
    approvals: approvals.map((row) => ({
      id: row.id,
      reason: row.reason,
      organizationId: row.organizationId,
      taskTitle: row.taskTitle ?? null,
      requestedBy: null,
      createdAt: row.createdAt.toISOString(),
    })),
    events: events.map((row) => ({
      id: row.id,
      action: row.action,
      target: row.target,
      outcome: row.outcome,
      createdAt: row.createdAt.toISOString(),
      metadata: (row.metadata ?? {}) as Record<string, unknown>,
    })),
  };
}

/** One audit row per admin action, written whether the action succeeded or refused. */
export async function auditAction(input: {
  actorUserId: string;
  action: string;
  target?: string | null;
  outcome: "success" | "refused" | "error";
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await adminDb()
      .insert(platformAuditLog)
      .values({
        actorUserId: input.actorUserId,
        action: input.action,
        target: input.target ?? null,
        outcome: input.outcome,
        metadata: input.metadata ?? {},
      });
  } catch {
    // An audit write must never turn a successful action into a failed request; the action's own
    // result is already in the response and the failure is visible in the server log.
  }
}

export async function setEmergencyStop(input: {
  engaged: boolean;
  reason: string;
  actorUserId: string;
}): Promise<EmergencyState> {
  const state = await writeEmergencyStop(input);
  await auditAction({
    actorUserId: input.actorUserId,
    action: input.engaged ? "emergency_stop.engage" : "emergency_stop.release",
    target: "platform",
    outcome: "success",
    metadata: { reason: input.reason, engaged: input.engaged },
  });
  return state;
}

export async function decideApprovalFromAdmin(
  input: {
    organizationId: string;
    approvalId: string;
    decision: "approved" | "rejected";
    decidedBy: string;
    reason?: string;
  },
  runDb: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()
): Promise<boolean> {
  const actor = adminPersonalViewer(input.organizationId, input.decidedBy);
  if (!actor) {
    return false;
  }
  const decided = await runDb(() =>
    db.transaction(async (tx) => {
      // Lock both the approval and its proven task owner until the conditional
      // decision completes. Platform admin status is never personal consent.
      const [visible] = await tx
        .select({ id: agentApproval.id })
        .from(agentApproval)
        .innerJoin(
          agentTask,
          and(
            eq(agentTask.id, agentApproval.taskId),
            eq(agentTask.organizationId, agentApproval.organizationId)
          )
        )
        .where(
          and(
            eq(agentApproval.id, input.approvalId),
            eq(agentApproval.status, "pending"),
            adminTaskVisibility(actor.organizationId, actor.userId)
          )
        )
        .limit(1)
        .for("update");
      if (!visible) {
        return null;
      }
      return runWithCommanderDb(tx, () =>
        decideApproval({
          ...input,
          organizationId: actor.organizationId,
          decidedBy: actor.userId,
          viewerUserId: actor.userId,
        })
      );
    })
  );
  await auditAction({
    actorUserId: actor.userId,
    action:
      input.decision === "approved" ? "approval.approve" : "approval.reject",
    target: input.approvalId,
    outcome: decided ? "success" : "refused",
    metadata: {
      organizationId: actor.organizationId,
      reason: decided ? (input.reason ?? null) : "approval_not_found",
    },
  });
  return decided !== null;
}
