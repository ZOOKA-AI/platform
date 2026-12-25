"use client";

import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { isTerminalStage, pollDelayMs } from "@/lib/agents/execution-stage";
import type { TaskDetail } from "@/lib/agents/task-detail";
import {
  startTaskStatusPolling,
  TaskStatusHttpError,
  type TaskStatusPollState,
} from "@/lib/agents/task-status-polling";
import { executionStagePresentation } from "@/lib/chat/status-presentation";

const STAGES: ReadonlySet<string> = new Set([
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
  "timed_out",
  "blocked",
  "stalled",
]);

/** A transient read failure must not be mistaken for task failure or stop tracking forever. */
export function ExecutionProgressCard({
  taskId,
  lang,
}: {
  taskId: string;
  lang?: "ar" | "en";
}) {
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<{
    taskId: string;
    attempt: number;
    state: TaskStatusPollState<TaskDetail>;
  }>({ taskId, attempt: 0, state: { kind: "loading" } });
  const [resolvedLang, setResolvedLang] = useState<"ar" | "en">("en");

  useEffect(() => {
    if (lang) {
      return;
    }
    const tag = document.documentElement.lang?.toLowerCase() ?? "";
    setResolvedLang(tag.startsWith("ar") ? "ar" : "en");
  }, [lang]);

  const t = lang ?? resolvedLang;

  useEffect(
    () =>
      startTaskStatusPolling<TaskDetail>({
        load: async (signal) => {
          const response = await fetch(
            `/api/agents/tasks/${encodeURIComponent(taskId)}`,
            {
              cache: "no-store",
              signal,
            }
          );
          if (!response.ok) {
            throw new TaskStatusHttpError(response.status);
          }
          const body = (await response.json()) as TaskDetail;
          if (
            body?.task?.id !== taskId ||
            typeof body?.line !== "string" ||
            !STAGES.has(body?.progress?.stage)
          ) {
            throw new Error("Invalid task status response");
          }
          return body;
        },
        nextDelay: (detail) => pollDelayMs(detail.progress.stage),
        onState: (state) => setView({ taskId, attempt, state }),
      }),
    [taskId, attempt]
  );

  const state: TaskStatusPollState<TaskDetail> =
    view.taskId === taskId && view.attempt === attempt
      ? view.state
      : { kind: "loading" };

  const detailsLink = (
    <a
      className="text-muted-foreground inline-flex min-h-11 w-fit items-center text-xs underline underline-offset-2"
      href={`/workspace/commander?task=${encodeURIComponent(taskId)}`}
    >
      {t === "ar"
        ? "التفاصيل والدليل في مركز القيادة"
        : "Details and evidence in Commander"}
    </a>
  );

  if (state.kind !== "ready") {
    const message =
      state.kind === "loading"
        ? t === "ar"
          ? "جارٍ قراءة حالة المهمة…"
          : "Reading the task state…"
        : state.kind === "retrying"
          ? t === "ar"
            ? "تعذّرت قراءة الحالة مؤقتًا. ستتم إعادة المحاولة…"
            : "State temporarily unavailable. Retrying…"
          : t === "ar"
            ? "تعذّر قراءة حالة المهمة. حالة التنفيذ غير مؤكدة."
            : "Could not read the task state. Execution status is unverified.";
    return (
      <div
        className="text-muted-foreground flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-xs"
        dir={t === "ar" ? "rtl" : "ltr"}
      >
        <span role="status">{message}</span>
        {state.kind === "unavailable" && (
          <button
            className="min-h-11 w-fit rounded-md border px-3 underline"
            onClick={() => setAttempt((n) => n + 1)}
            type="button"
          >
            {t === "ar" ? "إعادة التحقق" : "Check again"}
          </button>
        )}
        {detailsLink}
      </div>
    );
  }

  const detail = state.value;
  const stage = detail.progress.stage;
  const live = !isTerminalStage(stage);
  const label = executionStagePresentation(
    stage,
    detail.progress.evidenceVerified === true,
    t
  );

  return (
    <div
      className="flex min-w-0 flex-col gap-2 rounded-xl border p-3 text-xs"
      dir={t === "ar" ? "rtl" : "ltr"}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2" role="status">
        <Badge variant={stage === "failed" ? "destructive" : "secondary"}>
          {label}
        </Badge>
        <span className="min-w-0 break-words" dir="auto">
          {detail.line}
        </span>
        {live ? (
          <span className="text-muted-foreground">
            {t === "ar" ? "متابعة الحالة" : "Status updates"}
          </span>
        ) : null}
      </div>
      {detailsLink}
    </div>
  );
}
