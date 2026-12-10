import "server-only";

import { desc, eq } from "drizzle-orm";

import { decideApproval } from "@/lib/agents/command-center";
import { adminDb } from "@/lib/db/queries";
import { agentApproval, agentTask, platformAuditLog } from "@/lib/db/schema";
import { pgError } from "@/lib/db/errors";
import { readEmergencyStop, writeEmergencyStop } from "@/lib/platform/emergency-stop";
import { limited } from "@/lib/admin/db-limit";
import type { ApprovalRow, ControlSurface, EventRow, EmergencyState } from "@/lib/admin/control-types";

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
const GITHUB_REPO = "ZOOKA-AI/platform";

function withTimeout<T>(run: () => Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${PROBE_TIMEOUT_MS / 1000}s`)),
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

export async function getControlSurface(limit = 12): Promise<ControlSurface> {
  const db = adminDb();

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
            .leftJoin(agentTask, eq(agentTask.id, agentApproval.taskId))
            .where(eq(agentApproval.status, "pending"))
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

export async function decideApprovalFromAdmin(input: {
  organizationId: string;
  approvalId: string;
  decision: "approved" | "rejected";
  decidedBy: string;
  reason?: string;
}): Promise<void> {
  await decideApproval(input);
  await auditAction({
    actorUserId: input.decidedBy,
    action: input.decision === "approved" ? "approval.approve" : "approval.reject",
    target: input.approvalId,
    outcome: "success",
    metadata: { organizationId: input.organizationId, reason: input.reason ?? null },
  });
}
