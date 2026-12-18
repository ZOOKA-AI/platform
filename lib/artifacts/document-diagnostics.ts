export type DocumentFailureStage =
  | "lookup"
  | "generation"
  | "content_validation"
  | "save"
  | "readback"
  | "persistence_transaction";

export type DocumentFailureReporter = (
  stage: DocumentFailureStage,
  error: unknown
) => void;

const SAFE_FAILURE_CODES = new Set([
  "document_empty",
  "document_unchanged",
  "document_too_large",
  "document_unfilled_template",
  "document_readback_unverified",
  "document_source_mismatch",
]);

/** One bounded diagnostic per attempt; no prompt, content, IDs, or raw error text. */
export function createDocumentFailureReporter(
  operation: "create" | "update",
  kind: string,
  signal?: AbortSignal
): DocumentFailureReporter {
  let reported = false;
  return (stage, error) => {
    if (reported) {
      return;
    }
    reported = true;

    let code = `${stage}_failed`;
    if (
      signal?.aborted ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      code =
        signal?.reason instanceof Error && signal.reason.name === "TimeoutError"
          ? "document_timed_out"
          : "document_aborted";
    } else if (error instanceof Error && error.name === "TimeoutError") {
      code = "document_timed_out";
    } else if (
      error instanceof Error &&
      SAFE_FAILURE_CODES.has(error.message)
    ) {
      code = error.message;
    }

    console.error("document_operation_failed", {
      operation,
      kind: ["text", "code", "sheet"].includes(kind) ? kind : "unknown",
      stage,
      code,
    });
  };
}

export async function withDocumentFailureStage<T>(
  stage: DocumentFailureStage,
  work: () => Promise<T>,
  report: DocumentFailureReporter
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    report(stage, error);
    throw error;
  }
}
