import {
  isToolInputValidationError,
  TOOL_INPUT_FAILURE_MESSAGE,
} from "@/lib/ai/tool-input-error";

export type ChatFailureCode =
  | "MODEL_ERROR"
  | "PROVIDER_UNAVAILABLE"
  | "TIMEOUT"
  | "QUOTA_EXCEEDED"
  | "AUTHENTICATION_ERROR"
  | "DATABASE_ERROR"
  | "TOOL_EXECUTION_ERROR"
  | "TOOL_INPUT_ERROR"
  | "APPROVAL_REQUIRED"
  | "CONNECTION_INTERRUPTED"
  | "USER_CANCELLED";

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g, // OpenAI-style keys
  /\bAIza[A-Za-z0-9_-]{10,}/g, // Google keys
  /\bgh[pousr]_[A-Za-z0-9]{10,}/g, // GitHub tokens
  /\bBearer\s+[A-Za-z0-9._-]{8,}/gi, // bearer headers
  /\b[A-Za-z0-9_-]{32,}\b/g, // long opaque tokens
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // email addresses
];

/** Remove anything that looks like a credential or an identity, then cap the length. */
export function sanitizeFailureMessage(message: string): string {
  if (isToolInputValidationError(message)) {
    return TOOL_INPUT_FAILURE_MESSAGE;
  }
  let out = message;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[redacted]");
  }
  return out.replace(/\s+/g, " ").trim().slice(0, 300);
}

function textOf(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error).slice(0, 500);
  } catch {
    return "Unknown error";
  }
}

/**
 * Map a thrown value to one code. Ordered: the most specific signals first, so a 429 from a
 * provider is not reported as a generic model error, and a user pressing stop is not a fault.
 */
export function classifyChatFailure(error: unknown): {
  code: ChatFailureCode;
  message: string;
} {
  if (isToolInputValidationError(error)) {
    return { code: "TOOL_INPUT_ERROR", message: TOOL_INPUT_FAILURE_MESSAGE };
  }
  const raw = textOf(error);
  const text = raw.toLowerCase();
  const name = error instanceof Error ? error.name.toLowerCase() : "";

  const has = (...needles: string[]) => needles.some((n) => text.includes(n));

  let code: ChatFailureCode;
  if (
    has(
      "user_cancel",
      "user cancelled",
      "user canceled",
      "aborterror: the operation was aborted by the user"
    )
  ) {
    code = "USER_CANCELLED";
  } else if (
    has("timeout", "etimedout", "timed out", "deadline exceeded") ||
    name.includes("timeout")
  ) {
    code = "TIMEOUT";
  } else if (
    has(
      "quota",
      "rate limit",
      "too many requests",
      "429",
      "insufficient_quota",
      "limit reached"
    )
  ) {
    code = "QUOTA_EXCEEDED";
  } else if (
    has(
      "401",
      "403",
      "unauthorized",
      "forbidden",
      "invalid api key",
      "api key",
      "authentication",
      "permission denied"
    )
  ) {
    code = "AUTHENTICATION_ERROR";
  } else if (has("approval", "needs_approval", "requires approval")) {
    code = "APPROVAL_REQUIRED";
  } else if (
    has("tool_threw", "tool execution", "tool call", "zod", "invalid_type")
  ) {
    code = "TOOL_EXECUTION_ERROR";
  } else if (
    has(
      "database",
      "postgres",
      'relation "',
      "econnrefused: 5432",
      "pgerror",
      "sql"
    )
  ) {
    code = "DATABASE_ERROR";
  } else if (
    has(
      "econnreset",
      "socket hang up",
      "fetch failed",
      "network",
      "econnrefused",
      "enotfound",
      "dns"
    )
  ) {
    code = "CONNECTION_INTERRUPTED";
  } else if (
    has(
      "502",
      "503",
      "504",
      "500",
      "overloaded",
      "unavailable",
      "upstream",
      "service error"
    )
  ) {
    code = "PROVIDER_UNAVAILABLE";
  } else {
    code = "MODEL_ERROR";
  }

  return { code, message: sanitizeFailureMessage(raw) };
}
