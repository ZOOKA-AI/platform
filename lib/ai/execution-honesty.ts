import type { ExecutionLogEntry } from "@/lib/ai/execution-status";

/**
 * A server-side check of the reply text against the execution ledger.
 *
 * The system prompt already forbids claiming that queued work ran, and the tool result says so,
 * yet a small model still wrote "the execution was completed" and printed an output no process had
 * produced (preview test 2026-12-12). A prompt is a request; this is the check. It never edits the
 * model's words: it adds a visible notice to the run report when the text claims an execution that
 * the ledger does not show.
 */

export interface HonestyFinding {
  verdict: "unverified_execution_claim";
  /** Why the claim is not backed: queued work, a refused queue, or no execution tool at all. */
  basis: "queued_not_run" | "not_queued" | "no_execution_tool";
  note: { ar: string; en: string };
}

/** Tools whose SUCCESS is itself evidence that code or a command really ran. */
const EXECUTING_TOOLS = new Set(["runCode"]);
const QUEUE_TOOLS = new Set(["createExecutionTask"]);

// Claims that something was executed or produced output. Deliberately specific: a reply that says
// "تم إنشاء المستند" after createDocument is not an execution claim and must not be flagged.
const CLAIM_PATTERNS: RegExp[] = [
  /(?<!\p{L})تمت?\s+(?:عملية\s+)?(?:ال)?تنفيذ/gu,
  /(?<!\p{L})تم\s+تشغيل\s+(?:ال)?(?:كود|شيفرة|برنامج|سكربت|سكريبت)/gu,
  /(?<!\p{L})(?:نفّ?ذت|شغّ?لت)\s+(?:ال)?(?:كود|شيفرة|برنامج|سكربت|سكريبت)/gu,
  /(?<!\p{L})(?:ناتج|نتيجة|مخرجات)\s+(?:ال)?(?:تنفيذ|تشغيل)/gu,
  /\b(?:i\s+)?(?:ran|executed)\s+(?:the|your|this)\s+(?:code|script|program|command)/giu,
  /\b(?:execution|run)\s+(?:completed|succeeded|finished|was successful)/giu,
  /\b(?:code|script)\s+(?:was\s+)?(?:executed|run)\s+successfully/giu,
  /\b(?:the\s+)?output\s+(?:of\s+the\s+(?:code|script|execution)\s+)?(?:is|was)\s*:/giu,
];

// "لم يتم التنفيذ" / "was not executed" describe the truth; a negation just before a match cancels it.
const NEGATION = /(?:لم|لن|ما|لا|مش|not|never|n't|no)\s*$/iu;

export function claimsExecution(text: string): boolean {
  if (!text) {
    return false;
  }
  for (const pattern of CLAIM_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const before = text.slice(
        Math.max(0, (match.index ?? 0) - 12),
        match.index ?? 0
      );
      if (!NEGATION.test(before)) {
        return true;
      }
    }
  }
  return false;
}

export function assessExecutionHonesty(input: {
  text: string;
  executions: ExecutionLogEntry[];
}): HonestyFinding | undefined {
  if (!claimsExecution(input.text)) {
    return undefined;
  }
  const executed = input.executions.some(
    (entry) => EXECUTING_TOOLS.has(entry.tool) && entry.status === "SUCCESS"
  );
  if (executed) {
    return undefined;
  }
  const queueCalls = input.executions.filter((entry) =>
    QUEUE_TOOLS.has(entry.tool)
  );
  const otherTools = input.executions.filter(
    (entry) => !QUEUE_TOOLS.has(entry.tool)
  );
  // A claim next to real non-execution work (a document, a search) is ambiguous: leave it alone.
  if (queueCalls.length === 0 && otherTools.length > 0) {
    return undefined;
  }
  const basis: HonestyFinding["basis"] =
    queueCalls.length === 0
      ? "no_execution_tool"
      : queueCalls.some((entry) => entry.status === "SUCCESS")
        ? "queued_not_run"
        : "not_queued";
  const note =
    basis === "queued_not_run"
      ? {
          ar: "لم يُنفَّذ بعد: المهمة في الطابور فقط، ولا يوجد سجل تشغيل لها. أي ناتج في النص أعلاه غير مثبت.",
          en: "Not run yet: the task is only queued and has no execution record. Any output in the text above is unverified.",
        }
      : basis === "not_queued"
        ? {
            ar: "لم يُنفَّذ: تعذّر وضع المهمة في الطابور ولم يعمل أي منفّذ. أي ناتج في النص أعلاه غير مثبت.",
            en: "Not run: the task could not be queued and no executor ran it. Any output in the text above is unverified.",
          }
        : {
            ar: "لم يُنفَّذ: لم تعمل أي أداة تنفيذ في هذا الرد. أي ناتج في النص أعلاه غير مثبت.",
            en: "Not run: no execution tool ran in this reply. Any output in the text above is unverified.",
          };
  return { verdict: "unverified_execution_claim", basis, note };
}
