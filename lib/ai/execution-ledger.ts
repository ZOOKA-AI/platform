import type { ToolExecutionOptions, ToolSet } from "ai";
import { providerForTool } from "@/lib/agent/connector-status";
import { actionForTool } from "@/lib/agent/permissions";
import type { createRouteToolBudget } from "@/lib/ai/agent/route-scope";
import {
  classifyToolOutput,
  type ExecutionLogEntry,
  executionEvidence,
  outcomeForError,
} from "@/lib/ai/execution-status";
import { type Proof, proofFor } from "@/lib/proof/evidence";

/**
 * The record of what the server actually executed during one assistant turn.
 *
 * Every tool's `execute` is wrapped once, here, so the ledger cannot drift from the tool list: a
 * tool that is exposed to the model is a tool that is logged. Each call writes one structured log
 * line (`agent_tool_execution`) for the deployment logs and one ledger entry that is sent to the
 * chat with the reply. Neither carries the tool's input or output, which may hold private data;
 * only the tool name, call id, status, timing and the error text.
 */

type Logger = (line: Record<string, unknown>) => void;

/** Facts a tool states about its own call, read from known fields only - never the payload. */
export function describeOutput(output: unknown): {
  httpStatus: number | null;
  errorCode: string | null;
  connectorState: string | null;
} {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return { httpStatus: null, errorCode: null, connectorState: null };
  }
  const record = output as Record<string, unknown>;
  const status =
    typeof record.httpStatus === "number"
      ? record.httpStatus
      : typeof record.status === "number"
        ? record.status
        : null;
  const code =
    typeof record.code === "string" && record.code.length <= 64
      ? record.code
      : null;
  const state =
    typeof record.state === "string" && /^[A-Z_]{3,32}$/.test(record.state)
      ? record.state
      : null;
  return { httpStatus: status, errorCode: code, connectorState: state };
}

/**
 * A failure worth one more try: rate limits, provider 5xx, timeouts and dropped connections. Auth,
 * permission, not-found and validation failures are never retried: the answer would be the same.
 */
export function isTransientFailure(input: {
  httpStatus?: number | null;
  errorCode?: string | null;
  error?: string | null;
}): boolean {
  const status = input.httpStatus ?? null;
  if (status !== null) {
    if (status === 429 || status >= 500) {
      return true;
    }
    if (status >= 400) {
      return false;
    }
  }
  if (
    input.errorCode &&
    ["timeout", "network_error", "rate_limited"].includes(input.errorCode)
  ) {
    return true;
  }
  if (
    input.errorCode &&
    [
      "unauthorized",
      "auth_expired",
      "permission_denied",
      "not_connected",
      "not_found",
    ].includes(input.errorCode)
  ) {
    return false;
  }
  return /time(d)? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|socket hang up|\b(429|502|503|504)\b/i.test(
    input.error ?? ""
  );
}

export const RETRY_DELAY_MS = 400;

let sequence = 0;
function executionId(started: number) {
  sequence = (sequence + 1) % 1_000_000;
  return `exe_${started.toString(36)}_${sequence.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const defaultLogger: Logger = (line) => {
  console.info(JSON.stringify(line));
};

/**
 * The model used to report "Execution ID: N/A" (or a project id) because the id never reached it.
 * A plain-object result now carries the server's executionId, so the reply can quote the real one.
 * Arrays, primitives and streams are returned untouched.
 */
export function withExecutionId(output: unknown, id: string): unknown {
  if (
    !output ||
    typeof output !== "object" ||
    Array.isArray(output) ||
    Symbol.asyncIterator in output
  ) {
    return output;
  }
  return { ...(output as Record<string, unknown>), executionId: id };
}

export function createExecutionLedger(
  options: {
    context?: Record<string, string>;
    /** Enforce the server-created SDK step context before each chat tool callback. */
    enforceStepToolScope?: boolean;
    /** One request-wide budget across all registered tools, including approval prompts and retries. */
    toolCallBudget?: ReturnType<typeof createRouteToolBudget>;
    /** Revalidate the signed principal and workspace before each dispatch, including read retries. */
    authorizeExecution?: (
      toolName: string
    ) => Promise<boolean | "private_chat_required">;
    language?: "ar" | "en";
    log?: Logger;
    /** Called after a call that succeeded, with its entry (never the payload). Must not throw. */
    onSuccess?: (entry: ExecutionLogEntry) => void;
    /**
     * Called for EVERY call, success or failure. This is the durable execution record: the
     * deployment log rotates, and a failed call is exactly the one worth keeping.
     */
    onExecution?: (entry: ExecutionLogEntry) => void;
    /**
     * Checks returned evidence against the real thing (ZOOKA Proof step 2). Must not throw; a
     * failure to check leaves the evidence marked as a claim, never as verified.
     */
    verifyProof?: (proof: Proof) => Promise<Proof>;
  } = {}
) {
  const entries: ExecutionLogEntry[] = [];
  const log = options.log ?? defaultLogger;
  const budget = options.toolCallBudget;
  const takeCall = () => budget?.take() ?? true;
  const reservedApprovalCalls = new Set<string>();

  function record(entry: ExecutionLogEntry) {
    entries.push(entry);
    // The deployment log keeps whether there was proof, not the reference itself (a file path can
    // carry a user's file name). The reference reaches only the user's own chat and record.
    const { proof, ...loggable } = entry;
    log({
      event: "agent_tool_execution",
      ...options.context,
      ...loggable,
      ...(proof
        ? {
            proof: {
              status: proof.status,
              kind: proof.kind,
              verification: proof.verification,
              reason: proof.reason,
            },
          }
        : {}),
    });
    if (options.onExecution) {
      try {
        options.onExecution(entry);
      } catch {
        // Bookkeeping must never fail the tool call.
      }
    }
  }

  function wrapTools<T extends ToolSet>(
    tools: T,
    excluded?: (name: string, input: unknown) => boolean
  ): T {
    const wrapped: Record<string, unknown> = {};
    for (const [name, definition] of Object.entries(tools)) {
      const execute = (definition as { execute?: unknown }).execute;
      if (typeof execute !== "function") {
        wrapped[name] = definition;
        continue;
      }
      const allowed = (context: unknown) =>
        !options.enforceStepToolScope ||
        (context instanceof Set && context.has(name));
      const approval = definition.needsApproval;
      wrapped[name] = {
        ...definition,
        ...((options.enforceStepToolScope || excluded || budget) && approval
          ? {
              // An off-list call must return a refusal, never a prompt that could resume later.
              needsApproval: async (
                input: unknown,
                opts: ToolExecutionOptions
              ) => {
                if (
                  !allowed(opts.experimental_context) ||
                  excluded?.(name, input)
                ) {
                  return false;
                }
                const requiresApproval =
                  typeof approval === "function"
                    ? await approval(input, opts)
                    : approval;
                if (!requiresApproval) {
                  return false;
                }
                if (budget) {
                  const callId = String(opts.toolCallId);
                  if (reservedApprovalCalls.has(callId)) {
                    return true;
                  }
                  if (!takeCall()) {
                    return false;
                  }
                  reservedApprovalCalls.add(callId);
                }
                return true;
              },
            }
          : {}),
        execute: async (
          input: unknown,
          callOptions: { toolCallId?: string } & Record<string, unknown>
        ) => {
          const started = Date.now();
          const userExcluded = excluded?.(name, input);
          const permitted =
            !userExcluded && allowed(callOptions?.experimental_context);
          const callId = String(
            callOptions?.toolCallId ?? `${name}-${started}`
          );
          const reserved = reservedApprovalCalls.delete(callId);
          const base = {
            executionId: executionId(started),
            toolCallId: callId,
            tool: name,
            startedAt: new Date(started).toISOString(),
            // Only the providerId field of the input is read, to name the provider.
            provider: providerForTool(name, input),
            action: actionForTool(name),
            // Reaching execute for a gated tool means the SDK received the user's approval.
            approved: permitted && approval === true,
          };
          const stepAllowed = permitted;
          const callAllowed = reserved || (stepAllowed && takeCall());
          if (!stepAllowed || !callAllowed) {
            const output = {
              ok: false,
              state: "PERMISSION_DENIED",
              code: userExcluded
                ? "tool_excluded_by_user"
                : stepAllowed
                  ? "tool_call_limit"
                  : "step_tool_not_allowed",
              error: userExcluded
                ? "The user excluded this tool or provider. Do not retry or substitute an external service."
                : stepAllowed
                  ? "The request tool-call limit has been reached."
                  : "This tool is unavailable on the current step.",
            };
            record({
              ...base,
              approved: false,
              ...describeOutput(output),
              ...classifyToolOutput(output),
              attempts: 0,
              durationMs: Date.now() - started,
            });
            return withExecutionId(output, base.executionId);
          }
          const authorization = options.authorizeExecution
            ? await options.authorizeExecution(name)
            : true;
          if (authorization !== true) {
            const output = {
              ok: false,
              state: "PERMISSION_DENIED",
              code:
                authorization === "private_chat_required"
                  ? "private_chat_required"
                  : "tool_access_denied",
              error:
                authorization === "private_chat_required"
                  ? "This tool requires a private chat."
                  : "This tool is no longer authorized.",
            };
            record({
              ...base,
              approved: false,
              ...describeOutput(output),
              ...classifyToolOutput(output),
              attempts: 0,
              durationMs: Date.now() - started,
            });
            return withExecutionId(output, base.executionId);
          }
          // Reads only, one extra attempt, transient failures only. A write is never repeated: a
          // second send, post or commit is not a retry, it is a duplicate.
          const retryable = base.action === "READ";
          const aborted = () =>
            Boolean(
              (callOptions?.abortSignal as AbortSignal | undefined)?.aborted
            );
          const allowRetry = async () => {
            if (!takeCall()) {
              return false;
            }
            return options.authorizeExecution
              ? (await options.authorizeExecution(name)) === true
              : true;
          };
          let attempts = 1;
          const run = () =>
            (execute as (i: unknown, o: unknown) => unknown)(
              input,
              callOptions
            );
          try {
            let output: unknown;
            try {
              output = await run();
            } catch (firstError) {
              const message =
                firstError instanceof Error
                  ? firstError.message
                  : String(firstError);
              if (
                !retryable ||
                aborted() ||
                !isTransientFailure({ error: message }) ||
                !(await allowRetry())
              ) {
                throw firstError;
              }
              await new Promise((resolve) =>
                setTimeout(resolve, RETRY_DELAY_MS)
              );
              attempts = 2;
              output = await run();
            }
            if (
              attempts === 1 &&
              retryable &&
              !aborted() &&
              !(
                output &&
                typeof output === "object" &&
                Symbol.asyncIterator in output
              )
            ) {
              const first = {
                ...describeOutput(output),
                ...classifyToolOutput(output),
              };
              if (
                first.status === "FAILED" &&
                isTransientFailure(first) &&
                (await allowRetry())
              ) {
                await new Promise((resolve) =>
                  setTimeout(resolve, RETRY_DELAY_MS)
                );
                attempts = 2;
                output = await run();
              }
            }
            // Streaming tools return an async iterable; it is consumed by the SDK, not here, so the
            // call is recorded as having produced a result without inspecting it.
            const outcome =
              output &&
              typeof output === "object" &&
              Symbol.asyncIterator in output
                ? { status: "SUCCESS" as const }
                : classifyToolOutput(output);
            const streamed = Boolean(
              output &&
                typeof output === "object" &&
                Symbol.asyncIterator in output
            );
            const entry = {
              ...base,
              attempts,
              durationMs: Date.now() - started,
              ...describeOutput(output),
              ...outcome,
              evidence: executionEvidence(name, output),
              proof: streamed
                ? ({ status: "NOT_REQUIRED" } as Proof)
                : proofFor(base.action, outcome.status, output),
            };
            if (entry.proof.status === "PROVEN" && options.verifyProof) {
              try {
                entry.proof = await options.verifyProof(entry.proof);
              } catch {
                entry.proof = {
                  ...entry.proof,
                  verification: "CLAIMED",
                  reason: "check_unavailable",
                };
              }
            }
            record(entry);
            if (entry.status === "SUCCESS" && options.onSuccess) {
              try {
                options.onSuccess(entry);
              } catch {
                // Bookkeeping must never fail the tool call.
              }
            }
            return withExecutionId(
              output &&
                typeof output === "object" &&
                !Array.isArray(output) &&
                !(Symbol.asyncIterator in output)
                ? { ...output, executionEvidence: entry.evidence }
                : output,
              base.executionId
            );
          } catch (error) {
            const message =
              error instanceof Error && error.message
                ? error.message.slice(0, 500)
                : "The tool threw an error.";
            record({
              ...base,
              attempts,
              durationMs: Date.now() - started,
              httpStatus: null,
              errorCode: "tool_threw",
              connectorState: null,
              ...outcomeForError(message),
            });
            throw new Error(message);
          }
        },
      };
    }
    return wrapped as T;
  }

  return {
    wrapTools,
    entries: () => entries.slice(),
  };
}
