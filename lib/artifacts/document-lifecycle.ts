import type {
  DocumentFailureReporter,
  DocumentFailureStage,
} from "./document-diagnostics";

export const DOCUMENT_TIMEOUT_MS = 60_000;
export const DOCUMENT_CONTENT_LIMIT = 200_000;

export function assertDocumentContent(content: string): void {
  if (!content.trim()) {
    throw new Error("document_empty");
  }
  if (content.length > DOCUMENT_CONTENT_LIMIT) {
    throw new Error("document_too_large");
  }
  if (/\[(?:Insert Date|Team\/Individual|Topic)\]/i.test(content)) {
    throw new Error("document_unfilled_template");
  }
}

/** One bounded attempt. A failed save/readback never causes another model call. */
export async function persistVerifiedDocument<
  T extends { content: string | null },
  Receipt = unknown,
>(input: {
  content: string;
  previousContent?: string | null;
  signal: AbortSignal;
  save: () => Promise<Receipt>;
  read: () => Promise<T | undefined>;
  matchesRevision?: (stored: T, receipt: Receipt) => boolean;
  onFailure?: DocumentFailureReporter;
}): Promise<T> {
  let stage: DocumentFailureStage = "content_validation";
  try {
    input.signal.throwIfAborted();
    assertDocumentContent(input.content);
    if (input.content === input.previousContent) {
      throw new Error("document_unchanged");
    }
    stage = "save";
    const receipt = await awaitDocumentOperation(input.save(), input.signal);
    stage = "readback";
    input.signal.throwIfAborted();
    const stored = await awaitDocumentOperation(input.read(), input.signal);
    if (
      !stored ||
      stored.content !== input.content ||
      (input.matchesRevision && !input.matchesRevision(stored, receipt))
    ) {
      throw new Error("document_readback_unverified");
    }
    return stored;
  } catch (error) {
    input.onFailure?.(stage, error);
    throw error;
  }
}

export function documentSignal(parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(DOCUMENT_TIMEOUT_MS);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

/** Abort waiting, not the transaction: a late save is unverified and must be read back, never regenerated automatically. */
export function awaitDocumentOperation<T>(
  operation: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason ?? new Error("document_aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
    }
    operation
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** Per-tool-instance cache; never shared between users or workspaces. */
export function documentAttemptCache() {
  const attempts = new Map<string, Promise<unknown>>();
  return <T>(id: string, run: () => Promise<T>): Promise<T> => {
    const existing = attempts.get(id);
    if (existing) {
      return existing as Promise<T>;
    }
    const attempt = Promise.resolve().then(run);
    attempts.set(id, attempt);
    return attempt;
  };
}
