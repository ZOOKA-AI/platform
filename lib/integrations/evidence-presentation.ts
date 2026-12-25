import { type ConnectorState, panelState } from "../agent/connector-status";
import type { ProviderStatus } from "./providers";

/**
 * Presentation for a compact workspace/mode chooser. Keep the existing
 * connector panel's stored-state vocabulary, but never turn a connection badge,
 * catalogue entry or a historical tool run into a current verification.
 * This is display-only; it does not authorize tools or writes.
 */
export const READ_PROOF_MAX_AGE_MS = 15 * 60 * 1000;
export const OPERATION_PROOF_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type StoredState = Parameters<typeof panelState>[0]["stored"];
type ProofTime = "missing" | "fresh" | "stale" | "invalid";

type ConnectionBadge =
  | "SAVED"
  | "NOT_CONNECTED"
  | "RECONNECT_REQUIRED"
  | "INVALID_CREDENTIAL"
  | "UNAVAILABLE";

type ReadBadge =
  | "UNPROVEN"
  | "VERIFIED"
  | "STALE"
  | "NO_READ_PATH"
  | "FAILED"
  | "UNAVAILABLE"
  | "PERMISSION_DENIED"
  | "RECONNECT_REQUIRED"
  | "INVALID_CREDENTIAL"
  | "NOT_CONNECTED";

type OperationBadge =
  "NO_PROOF" | "PREVIOUS_SUCCESS" | "PROVEN" | "STALE" | "UNAVAILABLE";

export interface IntegrationEvidence {
  support: "AVAILABLE" | "EXPERIMENTAL" | "UNAVAILABLE";
  connection: ConnectionBadge;
  read: ReadBadge;
  operation: OperationBadge;
  /** Display only. Historical proof is not permission to write. */
  checkedAt: string | null;
  operationAt: string | null;
}

/** The API's checkedAt/executable timestamp is ISO text, not a boolean. */
function proofTime(
  value: string | null | undefined,
  now: number,
  maxAge: number
): ProofTime {
  if (value == null || value === "") {
    return "missing";
  }
  const at = Date.parse(value);
  if (!Number.isFinite(now) || !Number.isFinite(at) || at > now) {
    return "invalid";
  }
  return now - at <= maxAge ? "fresh" : "stale";
}

export function integrationEvidence(input: {
  catalogStatus: ProviderStatus;
  stored: StoredState | "unavailable";
  probe?: {
    state: ConnectorState;
    code?: string | null;
    checkedAt?: string | null;
  } | null;
  /** Only the actor's own current-workspace timestamp from executableProviders. */
  executedAt?: string | null;
  /** Explicit clock makes freshness deterministic for rendering and testing. */
  now: number;
}): IntegrationEvidence {
  const support =
    input.catalogStatus === "available"
      ? "AVAILABLE"
      : input.catalogStatus === "beta"
        ? "EXPERIMENTAL"
        : "UNAVAILABLE";
  const stored = input.stored;
  const probe = input.probe;
  const readTime = proofTime(
    probe?.checkedAt,
    input.now,
    READ_PROOF_MAX_AGE_MS
  );
  const operationTime = proofTime(
    input.executedAt,
    input.now,
    OPERATION_PROOF_MAX_AGE_MS
  );
  const legacy = stored === "unavailable" ? null : panelState({ stored });
  let connection: ConnectionBadge =
    legacy === null
      ? "UNAVAILABLE"
      : legacy === "INVALID_CREDENTIAL"
        ? "INVALID_CREDENTIAL"
        : legacy === "AUTH_EXPIRED"
          ? "RECONNECT_REQUIRED"
          : legacy === "CONNECTED"
            ? "SAVED"
            : "NOT_CONNECTED";
  let read: ReadBadge = "UNPROVEN";

  if (support === "UNAVAILABLE") {
    read = "NO_READ_PATH";
  } else if (stored === "unavailable") {
    read = "UNAVAILABLE";
  } else if (
    connection === "RECONNECT_REQUIRED" ||
    connection === "INVALID_CREDENTIAL" ||
    connection === "NOT_CONNECTED"
  ) {
    // Stored control state takes precedence until the card is refreshed.
    read = connection;
  } else if (probe?.code === "no_probe") {
    read = "NO_READ_PATH";
  } else if (probe) {
    switch (probe.state) {
      case "VERIFIED":
        read =
          readTime === "fresh"
            ? "VERIFIED"
            : readTime === "stale"
              ? "STALE"
              : "UNPROVEN";
        break;
      case "AUTH_EXPIRED":
        connection = "RECONNECT_REQUIRED";
        read = "RECONNECT_REQUIRED";
        break;
      case "INVALID_CREDENTIAL":
        connection = "INVALID_CREDENTIAL";
        read = "INVALID_CREDENTIAL";
        break;
      case "PERMISSION_DENIED":
        read = "PERMISSION_DENIED";
        break;
      case "NOT_CONNECTED":
        connection = "NOT_CONNECTED";
        read = "NOT_CONNECTED";
        break;
      case "PROVIDER_UNAVAILABLE":
        read = "UNAVAILABLE";
        break;
      case "TOOL_EXECUTION_FAILED":
        read = "FAILED";
        break;
      default:
        read = "UNPROVEN";
    }
  }

  const operation: OperationBadge =
    support === "UNAVAILABLE" || stored === "unavailable"
      ? "UNAVAILABLE"
      : operationTime === "stale"
        ? "STALE"
        : operationTime === "fresh"
          ? read === "VERIFIED"
            ? "PROVEN"
            : "PREVIOUS_SUCCESS"
          : "NO_PROOF";

  return {
    support,
    connection,
    read,
    operation,
    checkedAt:
      readTime === "fresh" || readTime === "stale"
        ? (probe?.checkedAt ?? null)
        : null,
    operationAt:
      operationTime === "fresh" || operationTime === "stale"
        ? (input.executedAt ?? null)
        : null,
  };
}
