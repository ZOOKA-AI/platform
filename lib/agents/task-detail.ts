import "server-only";

import {
  describeExecution,
  type ExecutionView,
  executionLine,
  summariseEvidence,
} from "./execution-progress";

/**
 * The single shape a chat message, a task page and a history row all read.
 *
 * Assembling it in one place is what stops the three surfaces from disagreeing: the chat
 * used to describe a run from the task status while the history page described it from
 * the execution row, so a task whose execution had failed could read as "running" in one
 * place and "failed" in another.
 */

export interface TaskForDetail {
  id: string;
  title: string;
  status: string;
  attempts?: number | null;
  maxAttempts?: number | null;
  approvalRequired?: boolean | null;
  createdAt?: Date | string | null;
  agentReport?: { evidence: string; reportedAt: Date } | null;
}

export interface ExecutionForDetail {
  status: string;
  tool?: string | null;
  startedAt?: Date | string | null;
  finishedAt?: Date | string | null;
  leaseExpiresAt?: Date | string | null;
  resultSummary?: unknown;
  evidenceRef?: string | null;
  error?: string | null;
  attempt?: number | null;
  durationMs?: number | null;
}

export interface TaskDetail {
  task: {
    id: string;
    title: string;
    status: string;
    attempts: number;
    maxAttempts: number;
  };
  progress: ExecutionView;
  line: string;
  evidence: {
    present: boolean;
    tool: string | null;
    reference: string | null;
    summary: unknown;
    size: number | null;
    reportedAt?: string;
  };
  timing: {
    startedAt: string | null;
    finishedAt: string | null;
    durationMs: number | null;
  };
  error: string | null;
}

const REPORT_LABELS = {
  completed: "Agent reported completion",
  failed: "Agent reported a failure",
  blocked: "Agent reported a blocker",
} as const;

/** The latest worker attempt takes precedence over an external report. */
export function buildTaskDetail(
  task: TaskForDetail,
  execution: ExecutionForDetail | null,
  now: Date = new Date()
): TaskDetail {
  const reportStage =
    task.status === "completed" ||
    task.status === "failed" ||
    task.status === "blocked"
      ? task.status
      : null;
  const report =
    !execution && reportStage && task.agentReport?.evidence.trim()
      ? ({ ...task.agentReport, stage: reportStage } as const)
      : null;
  const evidenceValue = execution?.resultSummary ?? report?.evidence ?? null;
  const summary = summariseEvidence({
    status: execution?.status ?? report?.stage ?? "pending",
    startedAt: execution?.startedAt ?? null,
    tool: execution?.tool ?? null,
    evidence: evidenceValue,
    error: execution?.error ?? null,
    leaseExpiresAt: execution?.leaseExpiresAt ?? null,
  });

  const progress: ExecutionView = report
    ? {
        stage: report.stage,
        label: REPORT_LABELS[report.stage],
        hint: null,
        evidence: summary,
        evidenceVerified: false,
        canRetry: false,
        canCancel: false,
        retryReason: null,
      }
    : describeExecution(
        execution
          ? {
              status: execution.status,
              startedAt: execution.startedAt ?? null,
              finishedAt: execution.finishedAt ?? null,
              tool: execution.tool ?? null,
              evidence: evidenceValue,
              error: execution.error ?? null,
              leaseExpiresAt: execution.leaseExpiresAt ?? null,
            }
          : null,
        {
          status: task.status,
          attempts: task.attempts ?? execution?.attempt ?? 0,
          maxAttempts: task.maxAttempts ?? null,
          approvalRequired: task.approvalRequired ?? null,
        },
        now
      );

  return {
    task: {
      id: task.id,
      title: task.title,
      status: task.status,
      attempts: task.attempts ?? execution?.attempt ?? 0,
      maxAttempts: task.maxAttempts ?? 3,
    },
    progress,
    line: report
      ? `${progress.label}. Pending independent verification.`
      : executionLine(progress),
    evidence: {
      present: summary.present,
      tool: summary.tool,
      reference: execution?.evidenceRef ?? null,
      summary: evidenceValue,
      size: summary.size,
      ...(report ? { reportedAt: report.reportedAt.toISOString() } : {}),
    },
    timing: {
      startedAt: execution?.startedAt
        ? new Date(execution.startedAt).toISOString()
        : null,
      finishedAt: execution?.finishedAt
        ? new Date(execution.finishedAt).toISOString()
        : null,
      durationMs: execution?.durationMs ?? null,
    },
    error: execution?.error ?? null,
  };
}
