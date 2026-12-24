import assert from "node:assert/strict";
import { InvalidToolInputError } from "ai";
import { test } from "vitest";
import {
  classifyChatFailure,
  sanitizeFailureMessage,
} from "@/lib/saas/chat-failure-codes";

/**
 * Production had three `chat_failed` rows and nothing else: no model, no code, no message. The
 * retry button therefore could not be explained from the database, only from a deployment log that
 * had already rotated. These tests pin the vocabulary the operational report will group by.
 */

const cases: [string, unknown, string][] = [
  [
    "rate limit",
    new Error("429 Too Many Requests: rate limit exceeded"),
    "QUOTA_EXCEEDED",
  ],
  [
    "timeout name",
    Object.assign(new Error("boom"), { name: "TimeoutError" }),
    "TIMEOUT",
  ],
  ["timeout text", new Error("request timed out after 300s"), "TIMEOUT"],
  [
    "unauthorized",
    new Error("401 Unauthorized: invalid api key"),
    "AUTHENTICATION_ERROR",
  ],
  ["forbidden", new Error("403 Forbidden"), "AUTHENTICATION_ERROR"],
  [
    "upstream",
    new Error("503 Service Unavailable from upstream"),
    "PROVIDER_UNAVAILABLE",
  ],
  ["socket", new Error("read ECONNRESET"), "CONNECTION_INTERRUPTED"],
  [
    "database",
    new Error('postgres error: relation "UsageEvent" does not exist'),
    "DATABASE_ERROR",
  ],
  [
    "tool",
    new Error("tool_threw: listGitHubRepos failed"),
    "TOOL_EXECUTION_ERROR",
  ],
  [
    "approval",
    new Error("requires approval before sending"),
    "APPROVAL_REQUIRED",
  ],
  [
    "cancel",
    new Error("AbortError: The operation was aborted by the user"),
    "USER_CANCELLED",
  ],
  ["unknown", new Error("something odd happened"), "MODEL_ERROR"],
];

for (const [label, error, expected] of cases) {
  test(`classifies ${label} as ${expected}`, () => {
    assert.equal(classifyChatFailure(error).code, expected);
  });
}

test("never stores a credential or an address in the failure message", () => {
  const raw =
    "provider said: key sk-abcdef1234567890 rejected for user someone@example.com with Bearer abcdefghijklmnop";
  const { message } = classifyChatFailure(new Error(raw));
  assert.ok(
    !message.includes("sk-abcdef1234567890"),
    "the key must be redacted"
  );
  assert.ok(
    !message.includes("someone@example.com"),
    "the address must be redacted"
  );
  assert.ok(
    !message.includes("abcdefghijklmnop"),
    "the bearer token must be redacted"
  );
  assert.match(message, /\[redacted\]/);
});

test("caps the stored message so one provider dump cannot fill the audit row", () => {
  const long = "x".repeat(2000);
  assert.ok(sanitizeFailureMessage(long).length <= 300);
});

test("tool input rejection cannot leak its private input or be classified by words inside it", () => {
  const input = JSON.stringify({
    prompt: "Private storyboard about 401 quota timeout approval database",
    token: "short-private-value",
  });
  const error = new InvalidToolInputError({
    toolName: "generateVideo",
    toolInput: input,
    cause: new Error(`Type validation failed: Value: ${input}`),
  });

  for (const sdkError of [
    error,
    error.message,
    String(error),
    { name: error.name, message: error.message },
  ]) {
    const result = classifyChatFailure(sdkError);
    assert.equal(result.code, "TOOL_INPUT_ERROR");
    assert.match(result.message, /validation.*before execution/i);
    assert.doesNotMatch(
      result.message,
      /Private storyboard|short-private|401|quota|timeout|database/
    );
  }
  assert.doesNotMatch(
    sanitizeFailureMessage(error.message),
    /Private storyboard|short-private/
  );
});
