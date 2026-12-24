/**
 * The honest state of a command that queued a task.
 *
 * Accepting a command only records a task. Whether the task then ran, is still
 * running, finished with evidence or failed is a separate fact, and the console
 * must never present the first as the last. This module turns the immediate
 * run attempt into one of four plain states with the reason kept visible.
 */

export type CommandPhase =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "cancelled"
  | "failed";

export interface CommandExecutionState {
  phase: CommandPhase;
  taskId: string;
  labelAr: string;
  labelEn: string;
  /** Machine reason when the phase is failed (or the attempt was deferred). */
  reason?: string;
  summary?: string;
  evidence?: Record<string, unknown> | null;
  executionId?: string | null;
  /** The immediate attempt did not succeed, but the task is still pending. */
  immediateRunFailed?: boolean;
  /** The task row's status as stored, when the caller read it. */
  taskStatus?: string;
}

/** Another worker already holds the task: it is running, not failed. */
const IN_PROGRESS_ERRORS = new Set([
  "task_already_claimed",
  "duplicate_execution",
]);

const LABELS: Record<CommandPhase, { ar: string; en: string }> = {
  queued: { ar: "اتسجّل", en: "Recorded" },
  running: { ar: "جارٍ التنفيذ", en: "Running" },
  awaiting_approval: { ar: "بانتظار الموافقة", en: "Awaiting approval" },
  completed: { ar: "اكتمل بالدليل", en: "Completed with evidence" },
  cancelled: { ar: "اتلغت", en: "Cancelled" },
  failed: { ar: "فشل", en: "Failed" },
};

function state(
  phase: CommandPhase,
  taskId: string,
  extra: Omit<
    CommandExecutionState,
    "phase" | "taskId" | "labelAr" | "labelEn"
  > &
    Partial<Pick<CommandExecutionState, "labelAr" | "labelEn">> = {}
): CommandExecutionState {
  return {
    phase,
    taskId,
    labelAr: LABELS[phase].ar,
    labelEn: LABELS[phase].en,
    ...extra,
  };
}

function hasEvidence(value: Record<string, unknown>): boolean {
  const evidence = value.evidence;
  const summary = value.summary;
  return (
    (typeof evidence === "object" &&
      evidence !== null &&
      Object.keys(evidence).length > 0) ||
    (typeof summary === "string" && summary.trim().length > 0)
  );
}

/**
 * @param taskId the task the command recorded
 * @param ranNow the immediate run attempt's outcome, or undefined when none was made
 */
export function commandExecutionState(
  taskId: string,
  ranNow: unknown,
  /** The task row's own status after the run, so the console never disagrees with the task list. */
  taskStatus?: string | null
): CommandExecutionState {
  const derived = deriveState(taskId, ranNow);
  // The immediate attempt failed but the task itself is still waiting: say exactly that.
  if (derived.phase === "failed" && taskStatus === "pending") {
    return state("queued", taskId, {
      reason: derived.reason,
      executionId: derived.executionId,
      immediateRunFailed: true,
      taskStatus,
      labelAr: "في الانتظار · التشغيل الفوري ما نجحش",
      labelEn: "Waiting · immediate run failed",
    });
  }
  return taskStatus ? { ...derived, taskStatus } : derived;
}

function deriveState(taskId: string, ranNow: unknown): CommandExecutionState {
  if (ranNow === undefined || ranNow === null || typeof ranNow !== "object") {
    return state("queued", taskId);
  }
  const outcome = ranNow as Record<string, unknown>;
  const status = typeof outcome.status === "string" ? outcome.status : "";
  const error = typeof outcome.error === "string" ? outcome.error : undefined;
  const summary =
    typeof outcome.summary === "string" ? outcome.summary : undefined;
  const executionId =
    typeof outcome.executionId === "string" ? outcome.executionId : null;

  if (outcome.ok === true && status === "completed") {
    // "It worked" without anything to show for it is not proof.
    if (!hasEvidence(outcome)) {
      return state("failed", taskId, {
        reason: "completed_without_evidence",
        executionId,
      });
    }
    const evidence =
      typeof outcome.evidence === "object" && outcome.evidence !== null
        ? (outcome.evidence as Record<string, unknown>)
        : null;
    return state("completed", taskId, { summary, evidence, executionId });
  }
  if (status === "cancelled") {
    // Stopped on purpose (by the owner or an emergency stop): not a failure.
    return state("cancelled", taskId, { reason: error, executionId });
  }
  if (status === "awaiting_approval") {
    return state("awaiting_approval", taskId, { reason: error, executionId });
  }
  if (status === "running" || (error && IN_PROGRESS_ERRORS.has(error))) {
    return state("running", taskId, { reason: error, executionId });
  }
  return state("failed", taskId, {
    reason: error ?? (status || "unknown_failure"),
    summary,
    executionId,
  });
}

/** Plain Arabic for the reasons an owner can act on; the code stays alongside it. */
const REASON_AR: Record<string, string> = {
  no_agent_with_tool:
    "مفيش وكيل نشط في مساحة العمل مسموح له بالأداة دي. فعّل وكيل أو اديله الأداة من مركز الوكلاء.",
  no_agent_identity: "الوكيل المكلّف بالمهمة مش نشط أو اتحذف.",
  inspector_unavailable: "وكيل الفحص الداخلي متعطّل أو اتشالت منه أداة الفحص.",
  tool_not_assigned: "الوكيل اللي استلم المهمة مش مسموح له بالأداة دي.",
  emergency_stop: "إيقاف الطوارئ شغّال في مساحة العمل.",
  run_unavailable: "العامل ماقدرش يبدأ التنفيذ دلوقتي.",
  workspace_readiness_unavailable:
    "الفحص بدأ، لكن قاعدة البيانات ما ردّتش على خطوة من خطواته. ابدأ فحصًا جديدًا بعد عودة الخدمة.",
  completed_without_evidence:
    "التنفيذ قال إنه خلص من غير أي دليل، فمش هنعتبره نجاح.",
  retry_limit_reached: "المهمة وصلت لأقصى عدد محاولات.",
};

export function reasonAr(reason: string | undefined): string {
  if (!reason) {
    return "غير معروف";
  }
  const plain = REASON_AR[reason];
  return plain ? `${plain} (${reason})` : reason;
}

/** One line for the console, with the reason never hidden in raw data. */
export function describeCommandState(value: CommandExecutionState): string {
  const head = `${value.labelAr} · المهمة ${value.taskId}`;
  if (value.phase === "completed") {
    return value.summary ? `${head}\n${value.summary}` : head;
  }
  if (value.phase === "failed") {
    return `${head}\nالسبب: ${reasonAr(value.reason)}`;
  }
  if (value.immediateRunFailed) {
    return `${head}\nالسبب: ${reasonAr(value.reason)}\nالمهمة لسه في الانتظار من غير أي محاولة تنفيذ، ومفيش تقرير لسه.`;
  }
  if (value.reason) {
    return `${head} (${value.reason})`;
  }
  return head;
}
