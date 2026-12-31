import { actionForTool } from "@/lib/agent/permissions";
import { classifyToolOutput } from "@/lib/ai/execution-status";
import { draftSources, matchesSource } from "@/lib/ai/tools/exclusions";
import {
  documentCreationBlocked,
  documentRequested,
  documentUpdateBlocked,
  singleDocumentRequested,
} from "@/lib/artifacts/request-intent";

/** Continue open plans after reads, without forcing a write or retrying a failed call.
 * The model still owns plan updates. Tool success is not task completion.
 * The interactive chat route additionally limits the complete stream to five steps.
 */
interface StepLike {
  toolCalls?: ReadonlyArray<{ toolName?: string; toolCallId?: string }>;
  toolResults?: ReadonlyArray<{
    toolName?: string;
    toolCallId?: string;
    input?: unknown;
    output?: unknown;
  }>;
}

export const PROGRESS_TOOL = "showTaskProgress";
export const MAX_FORCED_STEPS = 6;
const OPEN_STATUSES = new Set(["pending", "running"]);
const STOP_STATUSES = new Set([
  "failed",
  "blocked",
  "needs_approval",
  "awaiting_approval",
]);

type Guard = {
  activeTools?: string[];
  toolChoice: "required" | "none" | "auto";
} | null;

function names(step: StepLike): string[] {
  return (step.toolCalls ?? [])
    .map((c) => c.toolName)
    .filter((n): n is string => Boolean(n));
}

function latestPlan(steps: readonly StepLike[]) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const result = [...(steps[i].toolResults ?? [])]
      .reverse()
      .find((r) => r.toolName === PROGRESS_TOOL);
    if (result) {
      return (
        (
          result.output as
            | { steps?: ReadonlyArray<{ status?: string; tool?: string }> }
            | undefined
        )?.steps ?? []
      );
    }
  }
  return [];
}

export function openPlanSteps(steps: readonly StepLike[]): number {
  return latestPlan(steps).filter((s) => OPEN_STATUSES.has(s.status ?? ""))
    .length;
}

function existingDraftEdit(request: string) {
  return (
    documentRequested(request) &&
    documentCreationBlocked(request) &&
    !documentUpdateBlocked(request)
  );
}

// The SDK may execute all calls in one step concurrently. Bind the first
// write to distinct, successful source results from *completed* earlier steps.
function sourceGuard(
  steps: readonly StepLike[],
  available: readonly string[],
  request: string
): Guard {
  const sources = draftSources(request);
  if (!sources) {
    return null;
  }
  const stop: Guard = { activeTools: [], toolChoice: "none" };
  if (
    !sources.length ||
    sources.some((source) => !available.includes(source.tool))
  ) {
    return stop;
  }
  const pending = new Set(sources);
  for (const step of steps) {
    for (const result of step.toolResults ?? []) {
      if (result.toolName === PROGRESS_TOOL) {
        continue;
      }
      const source = sources.find((candidate) =>
        matchesSource(candidate, result.toolName ?? "", result.input)
      );
      if (
        !source ||
        !result.output ||
        typeof result.output !== "object" ||
        classifyToolOutput(result.output).status !== "SUCCESS" ||
        !source.verified(result.output as Record<string, unknown>)
      ) {
        return stop;
      }
      pending.delete(source);
    }
  }
  if (pending.size) {
    const activeTools = [...new Set([...pending].map((item) => item.tool))];
    if (steps.length === 0 && available.includes(PROGRESS_TOOL)) {
      activeTools.unshift(PROGRESS_TOOL);
    }
    return { activeTools, toolChoice: "required" };
  }
  const next = documentCreationBlocked(request)
    ? "updateDocument"
    : "createDocument";
  return available.includes(next)
    ? { activeTools: [next], toolChoice: "auto" }
    : stop;
}

export function progressGuard(
  steps: readonly StepLike[] | undefined,
  focusedToolNames: readonly string[],
  requestText = ""
): Guard {
  const done = steps ?? [];
  // Reuse the permission policy, never infer safety from an output's success flag.
  const reads = focusedToolNames.filter(
    (name) => name !== PROGRESS_TOOL && actionForTool(name) === "READ"
  );
  const stop: Guard = { activeTools: [], toolChoice: "none" };
  if (done.length === 0) {
    return (
      sourceGuard(done, focusedToolNames, requestText) ??
      (reads.length > 0 ? { toolChoice: "required" } : null)
    );
  }

  const lastStep = done.at(-1);
  if (!lastStep) {
    return null;
  }
  const last = names(lastStep);
  const results = lastStep.toolResults ?? [];
  // A missing result can be an approval request. Do not force any subsequent call.
  if (
    (lastStep.toolCalls ?? []).some(
      (call) =>
        !results.some(
          (result) =>
            result.toolName === call.toolName &&
            (!call.toolCallId || result.toolCallId === call.toolCallId)
        )
    )
  ) {
    return stop;
  }
  if (
    results.some((r) => {
      const output = r.output as { status?: unknown; state?: unknown } | null;
      return (
        classifyToolOutput(r.output).status !== "SUCCESS" ||
        [output?.status, output?.state].some(
          (state) =>
            typeof state === "string" && STOP_STATUSES.has(state.toLowerCase())
        )
      );
    })
  ) {
    return stop;
  }
  if (latestPlan(done).some((s) => STOP_STATUSES.has(s.status ?? ""))) {
    return stop;
  }
  // Count all continuation steps conservatively, including plan updates and text-only steps.
  if (done.length - 1 >= MAX_FORCED_STEPS) {
    return stop;
  }
  // A saved single draft may be edited, then read back, within this turn.
  // Never force a write, offer a second creation or re-open unrelated tools.
  // The document tools independently bind both follow-ups to the saved id.
  if (
    last.length === 1 &&
    results.length === 1 &&
    (last[0] === "createDocument" || last[0] === "updateDocument") &&
    (singleDocumentRequested(requestText) ||
      (last[0] === "updateDocument" && existingDraftEdit(requestText)))
  ) {
    const saved = results[0].output;
    if (
      !saved ||
      typeof saved !== "object" ||
      !("persisted" in saved) ||
      saved.persisted !== true
    ) {
      return stop;
    }
    const edit =
      last[0] === "createDocument" && !documentUpdateBlocked(requestText);
    const next = edit ? "updateDocument" : "readDocument";
    return focusedToolNames.includes(next)
      ? { activeTools: [next], toolChoice: "auto" }
      : stop;
  }
  if (
    last.some(
      (name) => actionForTool(name) !== "READ" || name === "readDocument"
    )
  ) {
    return stop;
  }
  const sourcePolicy = sourceGuard(done, focusedToolNames, requestText);
  if (sourcePolicy) {
    return sourcePolicy;
  }
  if (reads.length === 0) {
    return null;
  }

  const progressOnly =
    last.length > 0 && last.every((name) => name === PROGRESS_TOOL);
  const anyRealTool = done.some((s) =>
    names(s).some((name) => name !== PROGRESS_TOOL)
  );
  // A plan card may omit tool names. Forcing a read before a requested
  // save would make the model read before it has a verified document id.
  if (
    progressOnly &&
    !anyRealTool &&
    ((focusedToolNames.includes("createDocument") &&
      singleDocumentRequested(requestText)) ||
      (focusedToolNames.includes("updateDocument") &&
        existingDraftEdit(requestText)))
  ) {
    return null;
  }
  if (openPlanSteps(done) === 0 && (anyRealTool || !progressOnly)) {
    return null;
  }
  // A declared write step must remain available through the normal approval flow,
  // but is never forced. The model can update the plan after its prerequisite read.
  if (
    latestPlan(done).some(
      (step) =>
        OPEN_STATUSES.has(step.status ?? "") &&
        step.tool &&
        actionForTool(step.tool) !== "READ"
    )
  ) {
    return null;
  }
  // After a read allow a plan update as well. After a plan require a real read,
  // preventing progress-only loops. Writes are never in a forced continuation set.
  const activeTools =
    progressOnly || !focusedToolNames.includes(PROGRESS_TOOL)
      ? reads
      : [...reads, PROGRESS_TOOL];
  return { activeTools, toolChoice: "required" };
}
