/**
 * One vocabulary for "did this actually happen", shared by the server ledger, the chat UI and the
 * agent status panel.
 *
 * The rule this file exists to enforce: SUCCESS is never inferred. A tool part in the
 * `output-available` state used to render as a green "Completed" badge even when the tool returned
 * `{ error: "GitHub is not connected" }`, and tools without a renderer showed nothing at all, so the
 * only account of a run the user saw was the model's own prose - which, in a real test, reported
 * PASS for checks that never ran. Here a result only reads as SUCCESS when the output carries no
 * failure marker AND the server-side execution ledger recorded the call.
 */

export const EXECUTION_STATUSES = [
  "AVAILABLE",
  "CONNECTED",
  "EXECUTING",
  "SUCCESS",
  "FAILED",
  "BLOCKED",
  "NEEDS_APPROVAL",
  "NOT_TESTED",
] as const;

export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export type OutcomeStatus = Extract<
  ExecutionStatus,
  "SUCCESS" | "FAILED" | "BLOCKED"
>;

export interface ToolOutcome {
  status: OutcomeStatus;
  error?: string;
}

/** One line of the server-side execution ledger. Inputs and outputs are deliberately absent. */
export interface ExecutionLogEntry {
  /** Unique per execution, distinct from the model's toolCallId (which a retry can reuse). */
  executionId?: string;
  /** Calls made for this execution: 2 when a read was retried after a transient failure. */
  attempts?: number;
  toolCallId: string;
  tool: string;
  status: OutcomeStatus;
  /** Timestamp of the call (ISO). */
  startedAt: string;
  durationMs: number;
  error?: string;
  /** Provider the tool talks to (github, gmail, n8n, tavily...), when it talks to one. */
  provider?: string | null;
  /** READ, CREATE, UPDATE, DELETE or EXECUTE. */
  action?: string;
  /** The provider's HTTP status as the tool reported it. Null when no request was sent. */
  httpStatus?: number | null;
  /** Stable error code from the tool (not_connected, auth_expired, permission_denied...). */
  errorCode?: string | null;
  /** Connector state the tool reported (VERIFIED, AUTH_EXPIRED...). */
  connectorState?: string | null;
  /** True when this call ran only after the user approved it in the chat. */
  approved?: boolean;
  /** Bounded facts about this call; never proof that the entire task completed. */
  evidence?: ExecutionEvidence;
  /** ZOOKA Proof: whether a create/update returned something the user can check. */
  proof?: import("@/lib/proof/evidence").Proof;
}

/** Metadata only: never retain provider payloads, issue bodies, URLs or secrets. */
export interface ExecutionEvidence {
  scope: "issue_and_pull_request_metadata_only" | "tool_result_only";
  taskCompleted: false;
  returnedCount?: number;
  hasMore?: boolean;
  inspectedFiles?: false;
  inspectedChecks?: false;
  inspectedLogs?: false;
}

export function executionEvidence(
  tool: string,
  output: unknown
): ExecutionEvidence {
  if (tool !== "listGitHubIssues") {
    return { scope: "tool_result_only", taskCompleted: false };
  }
  const record =
    output && typeof output === "object"
      ? (output as Record<string, unknown>)
      : {};
  return {
    scope: "issue_and_pull_request_metadata_only",
    taskCompleted: false,
    ...(typeof record.returnedCount === "number" &&
    Number.isSafeInteger(record.returnedCount) &&
    record.returnedCount >= 0
      ? { returnedCount: record.returnedCount }
      : {}),
    ...(typeof record.hasMore === "boolean" ? { hasMore: record.hasMore } : {}),
    inspectedFiles: false,
    inspectedChecks: false,
    inspectedLogs: false,
  };
}

/** What the server knows about the model that answered, sent with every assistant reply. */
export interface ModelRunInfo {
  /** The id the user picked in the selector. */
  requested: string;
  /** The id that actually served the reply after routing and any fallback. */
  served: string;
  /** The model id the provider reported in its response, when it reported one. */
  providerModelId?: string;
  provider: "gateway" | "groq" | "google-direct" | "test";
  fallback?: { from: string; to: string; reason: string };
}

export interface RunReport {
  /** Deployment provenance, not a model-invented version or completion claim. */
  agentBuild?: {
    revision: string | null;
    continuationPolicy: "bounded-read-v2";
  };
  model: ModelRunInfo;
  /** `level` is "limited" when agent mode is on but no tool that acts is actually exposed. */
  agentMode: {
    requested: boolean;
    active: boolean;
    level?: "off" | "limited" | "full";
  };
  /** How the model was chosen and what the reply cost. Server data, never the model's claim. */
  routing?: {
    mode: string;
    taskType: string;
    complexity: string;
    selected: string;
    reason: string;
    estimatedCostUsd: number | null;
    /** Catalog estimate from recorded usage. Older reports used actualCostUsd for this estimate. */
    usageEstimateUsd?: number | null;
    actualCostUsd: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    switches: Array<{ from: string; to: string; reason: string }>;
  };
  toolsAvailable: string[];
  executions: ExecutionLogEntry[];
  /** Set when the model call itself failed, so the report never reads as a clean run. */
  modelError?: string;
  /** Server check of the reply text against the ledger: set when the text claims an execution that did not happen. */
  honesty?: import("@/lib/ai/execution-honesty").HonestyFinding;
  /** Set when the run stopped at its step or time limit with work left. */
  continuation?: {
    reason: "step_limit" | "time_limit";
    rounds: number;
    autoContinue: boolean;
  };
  generatedAt: string;
}

/**
 * One assistant message can carry several run reports: an approved tool call continues the same
 * message in a second request, and that request reports the execution the approval caused. The
 * message shows the latest model and routing, and every execution from every report, so a call
 * approved in the chat is matched to its server record instead of reading "no record".
 */
export function mergeRunReports(reports: RunReport[]): RunReport | undefined {
  if (reports.length === 0) {
    return undefined;
  }
  if (reports.length === 1) {
    return reports[0];
  }
  const latest = reports.at(-1);
  if (!latest) {
    return undefined;
  }
  const seen = new Set<string>();
  const executions: ExecutionLogEntry[] = [];
  for (const report of reports) {
    for (const entry of report.executions ?? []) {
      const key = entry.executionId ?? `${entry.toolCallId}:${entry.tool}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      executions.push(entry);
    }
  }
  return { ...latest, executions };
}

/**
 * Failures that mean "could not run here" rather than "ran and broke": missing connection,
 * missing configuration, missing permission, plan or quota limits, a pending or refused approval.
 */
/** Connector states and codes that mean "could not run here", never "ran and broke". */
// A refused credential (AUTH_EXPIRED) stays FAILED: the call ran and the provider said no.
const BLOCKED_STATES = new Set(["NOT_CONNECTED", "PERMISSION_DENIED"]);
const BLOCKED_CODES = new Set([
  "not_connected",
  "permission_denied",
  "no_probe",
  "not_configured",
]);

const BLOCKED_PATTERN =
  /not connected|not configured|not granted|reconnect|no n8n connection|permission|unauthori[sz]ed|forbidden|requires? (?:a )?(?:pro|business|paid|plan)|plan required|quota|rate.?limit|approval|denied|غير مُ?عدّ|غير مضبوط|غير متصل|غير مربوط|اربط|صلاحية|الحصة|الخطة/i;

function errorText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) {
    return value.trim().slice(0, 500);
  }
  if (value && typeof value === "object" && "message" in value) {
    return errorText((value as { message: unknown }).message);
  }
  return undefined;
}

export function outcomeForError(message: string): ToolOutcome {
  return {
    status: BLOCKED_PATTERN.test(message) ? "BLOCKED" : "FAILED",
    error: message,
  };
}

/** Classify what a tool's `execute` returned. Pure, so the server and the browser agree. */
export function classifyToolOutput(output: unknown): ToolOutcome {
  if (output === undefined || output === null) {
    return { status: "FAILED", error: "The tool returned no result." };
  }
  if (typeof output === "string" && output.trim() === "NO CONTENT AVAILABLE") {
    return {
      status: "FAILED",
      error:
        "The connector returned no readable content; access is not verified.",
    };
  }
  if (typeof output !== "object" || Array.isArray(output)) {
    return { status: "SUCCESS" };
  }
  const record = output as Record<string, unknown>;

  // Structured first: a connector result that names its state is classified by that state, not by
  // how its error sentence happens to be worded (the same "not connected" read as FAILED for
  // GitHub and BLOCKED for Gmail when only the text was matched).
  const structuredState =
    typeof record.state === "string" ? record.state : null;
  const structuredCode = typeof record.code === "string" ? record.code : null;
  if (
    (structuredState && BLOCKED_STATES.has(structuredState)) ||
    (structuredCode && BLOCKED_CODES.has(structuredCode))
  ) {
    return {
      status: "BLOCKED",
      error: errorText(record.error) ?? `${structuredState ?? structuredCode}`,
    };
  }

  const explicitError = errorText(record.error);
  if (explicitError) {
    return outcomeForError(explicitError);
  }
  if (record.ok === false || record.success === false) {
    const reason =
      errorText(record.message) ??
      errorText(record.reason) ??
      (typeof record.status === "number"
        ? `HTTP ${record.status}`
        : undefined) ??
      "The tool reported a failure.";
    return outcomeForError(reason);
  }
  if (typeof record.status === "number" && record.status >= 400) {
    return outcomeForError(`HTTP ${record.status}`);
  }
  return { status: "SUCCESS" };
}

interface ToolPartLike {
  type: string;
  state?: string;
  toolCallId?: string;
  output?: unknown;
  errorText?: string;
}

/**
 * The status to show for one tool part in the chat.
 *
 * `ledger` is the execution log the server attached to the same reply. When it is present, a
 * result without a matching ledger line cannot be SUCCESS. When it is absent (a message saved
 * before the ledger existed) the honest answer is NOT_TESTED: there is no record to show.
 */
export function classifyToolPart(
  part: ToolPartLike,
  ledger?: ExecutionLogEntry[]
): { status: ExecutionStatus; error?: string } {
  switch (part.state) {
    case "input-streaming":
    case "input-available":
    case "approval-responded":
      return { status: "EXECUTING" };
    case "approval-requested":
      return { status: "NEEDS_APPROVAL", error: "Waiting for your approval." };
    case "output-denied":
      return { status: "BLOCKED", error: "You declined this action." };
    case "output-error":
      return outcomeForError(part.errorText?.trim() || "The tool failed.");
    case "output-available": {
      const outcome = classifyToolOutput(part.output);
      if (outcome.status !== "SUCCESS") {
        return outcome;
      }
      const entry = ledger?.find((line) => line.toolCallId === part.toolCallId);
      if (!entry) {
        return {
          status: "NOT_TESTED",
          error: ledger
            ? "No server execution record for this call."
            : "This message predates execution records.",
        };
      }
      return entry.status === "SUCCESS"
        ? { status: "SUCCESS" }
        : { status: entry.status, error: entry.error };
    }
    default:
      return { status: "NOT_TESTED" };
  }
}

export const STATUS_LABELS: Record<
  ExecutionStatus,
  { ar: string; en: string }
> = {
  AVAILABLE: { ar: "متاح", en: "Available" },
  CONNECTED: { ar: "متصل", en: "Connected" },
  EXECUTING: { ar: "قيد التنفيذ", en: "Executing" },
  // SUCCESS is shown as PASS: it only ever appears with a server execution record.
  SUCCESS: { ar: "نجح (PASS)", en: "PASS" },
  FAILED: { ar: "فشل (FAIL)", en: "FAIL" },
  BLOCKED: { ar: "محجوب", en: "Blocked" },
  NEEDS_APPROVAL: { ar: "بانتظار موافقتك", en: "Needs approval" },
  NOT_TESTED: { ar: "لم يُختبر", en: "Not tested" },
};
