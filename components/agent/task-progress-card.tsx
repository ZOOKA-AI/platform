"use client";

import type { TaskPlan, TaskStepStatus } from "@/lib/ai/tools/task-plan";

const STATUS: Record<
  TaskStepStatus,
  { ar: string; icon: string; tone: string }
> = {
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

type Output = TaskPlan & {
  progress?: { done: number; total: number; state: string };
};

/**
 * The plan the agent declared through showTaskProgress, with each step's status and the execution
 * id it cites. Rendered from the stored tool part, so it survives reloads and the approval round trip.
 */
export function TaskProgressCard({ output }: { output: Output }) {
  const progress = output.progress ?? {
    done: 0,
    total: output.steps.length,
    state: "in_progress",
  };
  const occurrences = new Map<string, number>();
  const percent =
    progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div
      className="bg-muted/20 w-full rounded-lg border p-3 text-sm"
      data-testid="task-progress"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{output.goal}</span>
        <span className="text-muted-foreground shrink-0 text-xs">
          {STATE_LABEL[progress.state] ?? progress.state} · {progress.done}/
          {progress.total}
        </span>
      </div>
      <div
        aria-hidden
        className="bg-muted mt-2 h-1.5 w-full overflow-hidden rounded-full"
      >
        <div
          className="h-full bg-emerald-500 transition-all"
          style={{ width: `${percent}%` }}
        />
      </div>
      <ol className="mt-3 space-y-1.5">
        {output.steps.map((step) => {
          // Titles can repeat, including steps without a tool execution yet.
          const identity = JSON.stringify([
            step.title,
            step.tool,
            step.executionId,
          ]);
          const copy = occurrences.get(identity) ?? 0;
          occurrences.set(identity, copy + 1);
          const s = STATUS[step.status];
          return (
            <li className="flex items-start gap-2" key={`${identity}:${copy}`}>
              <span className={`w-4 shrink-0 text-center ${s.tone}`}>
                {s.icon}
              </span>
              <div className="min-w-0 flex-1">
                <span>{step.title}</span>
                <span className={`ms-2 text-xs ${s.tone}`}>{s.ar}</span>
                {(step.tool || step.executionId) && (
                  <div
                    className="text-muted-foreground truncate text-xs"
                    dir="ltr"
                  >
                    {[step.tool, step.executionId].filter(Boolean).join(" · ")}
                  </div>
                )}
                {step.note && (
                  <div className="text-muted-foreground text-xs">
                    {step.note}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
