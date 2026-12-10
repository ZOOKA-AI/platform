const TOOL_INPUT_ERROR_NAME = "AI_InvalidToolInputError";

export const TOOL_INPUT_FAILURE_MESSAGE =
  "Tool input failed validation before execution.";

/**
 * AI SDK emits the error object for tool-input-error and its message for the
 * later tool-output-error. Inspect only the diagnostic prefix: the remainder
 * can contain the user's entire private prompt and must never be logged.
 */
export function isToolInputValidationError(error: unknown): boolean {
  if (
    error &&
    typeof error === "object" &&
    "name" in error &&
    error.name === TOOL_INPUT_ERROR_NAME
  ) {
    return true;
  }

  const message =
    typeof error === "string"
      ? error
      : error && typeof error === "object" && "message" in error
        ? error.message
        : undefined;

  return (
    typeof message === "string" &&
    /^(?:AI_InvalidToolInputError:\s*)?Invalid input for tool [A-Za-z0-9_.-]{1,128}:/.test(
      message.slice(0, 256)
    )
  );
}
