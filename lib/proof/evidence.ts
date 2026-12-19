/**
 * ZOOKA Proof, step 1: a tool call that claims to have created or changed something must hand back
 * something the user can check. "SUCCESS" from the ledger means the tool did not report a failure;
 * PROVEN additionally means it returned an identifier or a link for the thing it says it made.
 *
 * Only known identifier fields are read, never the payload, and a value is kept only when it looks
 * like an identifier: no spaces, no "@" (so no email address), short, and for links the origin and
 * path without the query string (signed URLs carry their signature there).
 */

export type ProofStatus = "PROVEN" | "UNPROVEN" | "NOT_REQUIRED";

export type ProofKind =
  | "file"
  | "message"
  | "execution"
  | "commit"
  | "deployment"
  | "payment"
  | "record";

/**
 * What the server confirmed about the evidence, separately from what the tool claimed.
 * VERIFIED: checked against the real thing (the file exists in this workspace, is not empty).
 * REJECTED: checked and false (no such file, another workspace's path, empty file).
 * CLAIMED: an identifier was returned but this kind cannot be checked yet, or the check was
 * unavailable. It is shown as a claim, never as verified.
 */
export type ProofVerification = "VERIFIED" | "REJECTED" | "CLAIMED";

export interface Proof {
  status: ProofStatus;
  kind?: ProofKind;
  ref?: string;
  verification?: ProofVerification;
  /** Why a claim was rejected or could not be checked. Fixed wording, never tool output. */
  reason?: string;
  /** Facts read from the store, not from the tool: size in bytes, type, content fingerprint, time. */
  facts?: {
    size?: number;
    contentType?: string;
    etag?: string;
    storedAt?: string;
  };
  checkedAt?: string;
}

/** Field name → what it proves, most specific first. */
const EVIDENCE_FIELDS: [string, ProofKind][] = [
  ["transactionId", "payment"],
  ["paymentIntentId", "payment"],
  ["deploymentId", "deployment"],
  ["commitRef", "commit"],
  ["commitSha", "commit"],
  ["sha", "commit"],
  ["executionId", "execution"],
  ["messageId", "message"],
  ["assetUrl", "file"],
  ["downloadUrl", "file"],
  ["fileUrl", "file"],
  ["url", "file"],
  ["path", "file"],
  ["htmlUrl", "record"],
  ["html_url", "record"],
  ["postId", "record"],
  ["documentId", "record"],
  ["id", "record"],
];

/** Actions whose success is a claim about a new or changed thing. */
const REQUIRES_EVIDENCE = new Set(["CREATE", "UPDATE"]);

export function cleanRef(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  if (text.length < 2 || text.length > 300 || /\s|@/.test(text)) {
    return null;
  }
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      return `${url.origin}${url.pathname}`;
    } catch {
      return null;
    }
  }
  return /^[\p{L}\p{N}_./:#%-]+$/u.test(text) ? text : null;
}

function findEvidence(record: Record<string, unknown>): Proof | null {
  for (const [field, kind] of EVIDENCE_FIELDS) {
    const ref = cleanRef(record[field]);
    if (ref) {
      return { status: "PROVEN", kind, ref };
    }
  }
  return null;
}

/**
 * The proof for one execution. `output` is what the tool returned, before the ledger adds its own
 * execution id (that id proves the call happened, not that the thing was made).
 */
export function proofFor(
  action: string | undefined,
  status: string,
  output: unknown
): Proof {
  // A tool of any action that names evidence explicitly (a run that delivered a file) is held to it.
  if (
    status === "SUCCESS" &&
    output &&
    typeof output === "object" &&
    !Array.isArray(output)
  ) {
    const declared = cleanRef((output as Record<string, unknown>).evidencePath);
    if (declared) {
      return { status: "PROVEN", kind: "file", ref: declared };
    }
  }
  if (status !== "SUCCESS" || !action || !REQUIRES_EVIDENCE.has(action)) {
    return { status: "NOT_REQUIRED" };
  }
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return { status: "UNPROVEN" };
  }
  const record = output as Record<string, unknown>;
  const direct = findEvidence(record);
  if (direct) {
    return direct;
  }
  // One level down, for tools that wrap their result as { data: {...} } or { result: {...} }.
  for (const key of ["data", "result", "file", "document", "asset"]) {
    const nested = record[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const found = findEvidence(nested as Record<string, unknown>);
      if (found) {
        return found;
      }
    }
  }
  return { status: "UNPROVEN" };
}

/** Calls whose claim is not backed: nothing checkable returned, or the check found it false. */
export function unprovenCount(entries: Array<{ proof?: Proof }>): number {
  return entries.filter(
    (entry) =>
      entry.proof?.status === "UNPROVEN" ||
      entry.proof?.verification === "REJECTED"
  ).length;
}
