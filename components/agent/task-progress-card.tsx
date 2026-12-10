"use client";

import type { TaskPlan, TaskStepStatus } from "@/lib/ai/tools/task-plan";

const STATUS: Record<TaskStepStatus, { ar: string; icon: string; tone: string }> = {
  pending: { ar: "بانتظار التنفيذ", icon: "○", tone: "text-muted-foreground" },
  running: { ar: "قيد التنفيذ", icon: "◐", tone: "text-sky-500" },
  done: { ar: "تم", icon: "✓", tone: "text-emerald-500" },
  failed: { ar: "فشل", icon: "✕", tone: "text-red-500" },
  blocked: { ar: "متوقف", icon: "!", tone: "text-orange-500" },
  needs_approval: { ar: "بانتظار موافقتك", icon: "⏸", tone: "text-amber-500" },
  skipped: { ar: "تم تخطيه", icon: "–", tone: "text-muted-foreground" },
};

const STATE_LABEL: Record<string, string> = {
  complete: "اكتملت المهمة",
  in_progress: "قيد التنفيذ",
  waiting_for_approval: "بانتظار موافقتك",
  blocked: "متوقفة",
  attention: "تحتاج انتباهًا",
};

type Output = TaskPlan & { progress?: { done: number; total: number; state: string } };

/**
 * The plan the agent declared through showTaskProgress, with each step's status and the execution
 * id it cites. Rendered from the stored tool part, so it survives reloads and the approval round trip.
 */
export function TaskProgressCard({ output }: { output: Output }) {
  const progress = output.progress ?? { done: 0, total: output.steps.length, state: "in_progress" };
  const percent = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="w-full rounded-lg border bg-muted/20 p-3 text-sm" data-testid="task-progress">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{output.goal}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {STATE_LABEL[progress.state] ?? progress.state} · {progress.done}/{progress.total}
        </span>
      </div>
      <div aria-hidden className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
      </div>
      <ol className="mt-3 space-y-1.5">
        {output.steps.map((step, index) => {
          const s = STATUS[step.status];
          return (
            <li className="flex items-start gap-2" key={`${index}-${step.title}`}>
              <span className={`w-4 shrink-0 text-center ${s.tone}`}>{s.icon}</span>
              <div className="min-w-0 flex-1">
                <span>{step.title}</span>
                <span className={`ms-2 text-xs ${s.tone}`}>{s.ar}</span>
                {(step.tool || step.executionId) && (
                  <div className="truncate text-xs text-muted-foreground" dir="ltr">
                    {[step.tool, step.executionId].filter(Boolean).join(" · ")}
                  </div>
                )}
                {step.note && <div className="text-xs text-muted-foreground">{step.note}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
