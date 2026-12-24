import assert from "node:assert/strict";
import { InvalidToolInputError } from "ai";
import { test, vi } from "vitest";
import {
  describeModelProviderFailure,
  getMissingModelProviderMessage,
  logModelProviderFailure,
} from "@/lib/ai/provider-diagnostics";

test("model provider readiness recognizes supported runtime credentials", () => {
  const missing = {
    aiGatewayApiKey: "",
    geminiApiKey: "",
    vercel: "",
  };
  assert.match(
    getMissingModelProviderMessage("en", missing) ?? "",
    /AI_GATEWAY_API_KEY/
  );
  assert.match(
    getMissingModelProviderMessage("ar", missing) ?? "",
    /AI_GATEWAY_API_KEY/
  );
  assert.equal(
    getMissingModelProviderMessage("en", { ...missing, isTest: true }),
    null
  );
  assert.equal(
    getMissingModelProviderMessage("en", {
      ...missing,
      aiGatewayApiKey: "configured",
    }),
    null
  );
  assert.equal(
    getMissingModelProviderMessage("en", {
      ...missing,
      geminiApiKey: "configured",
    }),
    null
  );
  assert.equal(
    getMissingModelProviderMessage("en", { ...missing, vercel: "1" }),
    null
  );
});

test("invalid tool input has the same safe diagnosis in both SDK error shapes", () => {
  const privateInput = JSON.stringify({
    prompt: "Private video storyboard: 401 quota timeout",
  });
  const error = new InvalidToolInputError({
    toolName: "generateVideo",
    toolInput: privateInput,
    cause: new Error(`Type validation failed: Value: ${privateInput}`),
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    for (const sdkError of [error, error.message, String(error)]) {
      const english = describeModelProviderFailure(sdkError, "en");
      const arabic = describeModelProviderFailure(sdkError, "ar");
      assert.match(english, /tool.*input.*format/i);
      assert.match(arabic, /الأداة.*المدخلات/);
      assert.doesNotMatch(
        english + arabic,
        /AI Gateway|Private video|401|quota|timeout/
      );
      logModelProviderFailure(sdkError, "test-model", "chat");
    }
    assert.equal(log.mock.calls.length, 3);
    for (const call of log.mock.calls) {
      assert.equal(call[1].errorName, "AI_InvalidToolInputError");
      assert.doesNotMatch(
        JSON.stringify(call),
        /Private video|401|quota|timeout/
      );
    }
  } finally {
    log.mockRestore();
  }
});

test("unrelated error text mentioning tool input is not treated as a validation rejection", () => {
  assert.match(
    describeModelProviderFailure(
      {
        statusCode: 401,
        message: "Remote response mentioned Invalid input for tool",
      },
      "en"
    ),
    /AI Gateway key/
  );
});

test("model provider failures give safe actionable localized messages", () => {
  assert.match(
    describeModelProviderFailure({ statusCode: 401 }, "en"),
    /AI Gateway key/
  );
  assert.match(
    describeModelProviderFailure({ statusCode: 402 }, "ar"),
    /الفوترة/
  );
  assert.match(
    describeModelProviderFailure({ statusCode: 404 }, "en"),
    /model ID/
  );
  assert.match(
    describeModelProviderFailure({ statusCode: 429 }, "en"),
    /rate limit/
  );
  assert.match(
    describeModelProviderFailure({ name: "TimeoutError" }, "ar"),
    /مهلة/
  );
  assert.match(
    describeModelProviderFailure(
      new Error("secret-bearing upstream body"),
      "en"
    ),
    /review server logs/
  );
  assert.doesNotMatch(
    describeModelProviderFailure(
      new Error("secret-bearing upstream body"),
      "en"
    ),
    /secret-bearing/
  );
});
