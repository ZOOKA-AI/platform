import { tool } from "ai";
import { z } from "zod";

/**
 * The visible plan of a multi-step task.
 *
 * Since working notes are dropped from the reply (hold-tool-step-text), the plan needs a structured
 * channel: the model states the goal and its steps here and updates their status as it goes. The
 * call is stored as a tool part of the assistant message, so the plan stays in the conversation's
 * context across steps and across the approval round trip, and the chat renders it as a progress
 * card. It has no side effect and reaches no provider: it cannot mark real work as done, because a
 * step's status is only text the user can check against the execution ids it cites.
 */
export const TASK_STEP_STATUSES = [
  "pending",
  "running",
  "done",
  "failed",
  "blocked",
  "needs_approval",
  "skipped",
] as const;
export type TaskStepStatus = (typeof TASK_STEP_STATUSES)[number];

const EXECUTION_ID = /^exe_[a-z0-9_]{6,60}$/;

/**
 * Close-enough statuses a light model sends ("completed", "in_progress", "error"...). Production
 * 2026-11-29 (chat 2014d4b0): gemini-2.5-flash-lite sent plan input the strict schema rejected
 * three times (AI_InvalidToolInputError), each a failed step. The input is now normalized, not
 * rejected; an id that is not a real execution id is dropped rather than shown.
 */
const STATUS_ALIASES: Record<string, TaskStepStatus> = {
  pending: "pending",
  todo: "pending",
  queued: "pending",
  not_started: "pending",
  waiting: "pending",
  running: "running",
  in_progress: "running",
  inprogress: "running",
  started: "running",
  active: "running",
  done: "done",
  complete: "done",
  completed: "done",
  success: "done",
  succeeded: "done",
  finished: "done",
  ok: "done",
  failed: "failed",
  fail: "failed",
  error: "failed",
  errored: "failed",
  blocked: "blocked",
  needs_approval: "needs_approval",
  awaiting_approval: "needs_approval",
  approval: "needs_approval",
  waiting_approval: "needs_approval",
  skipped: "skipped",
  skip: "skipped",
  cancelled: "skipped",
  canceled: "skipped",
};

export function normalizeStatus(value: unknown): TaskStepStatus {
  const key = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return STATUS_ALIASES[key] ?? "pending";
}

const stepInput = z
  .object({
    title: z.string().trim().max(160).optional(),
    name: z.string().trim().max(160).optional(),
    status: z.string().max(40).optional(),
    tool: z.string().trim().max(64).optional(),
    executionId: z
      .string()
      .max(120)
      .optional()
      .describe(
        "The executionId a tool result returned for this step. Never invent one."
      ),
    note: z.string().trim().max(200).optional(),
  })
  .transform((step) => ({
    title: (step.title || step.name || "Step").slice(0, 160),
    status: normalizeStatus(step.status),
    ...(step.tool ? { tool: step.tool } : {}),
    ...(step.executionId && EXECUTION_ID.test(step.executionId.trim())
      ? { executionId: step.executionId.trim() }
      : {}),
    ...(step.note ? { note: step.note } : {}),
  }));

export const taskPlanInput = z
  .object({
    goal: z
      .string()
      .trim()
      .max(300)
      .optional()
      .describe("The user's goal in one sentence."),
    steps: z.array(stepInput).min(1).max(30),
  })
  .transform((plan) => ({
    goal: (plan.goal || "Task").slice(0, 300),
    steps: plan.steps.slice(0, 12),
  }));
export type TaskPlan = z.output<typeof taskPlanInput>;

export function summarizePlan(plan: TaskPlan) {
  const count = (status: TaskStepStatus) =>
    plan.steps.filter((s) => s.status === status).length;
  const done = count("done") + count("skipped");
  const total = plan.steps.length;
  const state =
    count("failed") > 0
      ? "attention"
      : count("needs_approval") > 0
        ? "waiting_for_approval"
        : count("blocked") > 0
          ? "blocked"
          : done === total
            ? "complete"
            : "in_progress";
  return { done, total, state } as const;
}

export function createTaskPlanTools() {
  return {
    showTaskProgress: tool({
      description:
        "Show the plan of a task that needs two or more tool steps, then call it again with updated statuses as steps finish. Call it first with all steps 'pending', then run the steps (reads without asking; writes through their own tools, which show the user Approve/Deny), and update: 'done' with the step's executionId, 'failed' with the reason, 'needs_approval' while a write waits. It changes nothing and is not proof of work: only the cited executionIds are.",
      inputSchema: taskPlanInput,
      execute: async (plan: TaskPlan) => ({
        ok: true,
        ...plan,
        progress: summarizePlan(plan),
      }),
    }),
  };
}
