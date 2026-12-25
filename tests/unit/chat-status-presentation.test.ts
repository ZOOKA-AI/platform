import assert from "node:assert/strict";
import { test } from "vitest";
import type { ExecutionStage } from "@/lib/agents/execution-stage";
import {
  executionStagePresentation,
  type VoiceAvailability,
  voiceControlPresentation,
} from "@/lib/chat/status-presentation";

const unavailable = [
  "checking",
  "unsupported",
  "unavailable",
  "unverified",
] as const satisfies readonly VoiceAvailability[];
const stages: ExecutionStage[] = [
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
  "timed_out",
  "blocked",
  "stalled",
];

for (const lang of ["ar", "en"] as const) {
  test(`[${lang}] unavailable voice never permits starting`, () => {
    for (const availability of unavailable) {
      const result = voiceControlPresentation(availability, "idle", lang);
      assert.equal(result.canStart, false);
      assert.equal(result.inSession, false);
      assert.ok(result.status);
      assert.equal(result.action, result.status);
    }
  });

  test(`[${lang}] ready voice exposes an explicit start`, () => {
    const result = voiceControlPresentation("ready", "idle", lang);
    assert.equal(result.canStart, true);
    assert.equal(result.inSession, false);
    assert.ok(result.action);
  });

  test(`[${lang}] pending and active sessions always allow stopping`, () => {
    for (const availability of [...unavailable, "ready"] as const) {
      const connecting = voiceControlPresentation(
        availability,
        "connecting",
        lang
      );
      const active = voiceControlPresentation(availability, "active", lang);
      assert.equal(connecting.inSession, true);
      assert.equal(active.inSession, true);
      assert.equal(connecting.canStart, false);
      assert.equal(active.canStart, false);
      assert.notEqual(connecting.action, active.action);
    }
  });

  test(`[${lang}] voice connection failure remains retryable only when ready`, () => {
    const before = voiceControlPresentation("ready", "idle", lang);
    const error = voiceControlPresentation("ready", "error", lang);
    assert.equal(error.canStart, true);
    assert.notEqual(before.status, error.status);
    assert.notEqual(before.action, error.action);
    for (const availability of unavailable) {
      assert.equal(
        voiceControlPresentation(availability, "error", lang).canStart,
        false
      );
    }
  });

  test(`[${lang}] all nine execution stages have distinct labels`, () => {
    const labels = stages.map((stage) =>
      executionStagePresentation(stage, true, lang)
    );
    assert.equal(new Set(labels).size, stages.length);
    assert.ok(labels.every((label) => label.length > 0));
  });

  test(`[${lang}] completion without evidence is never confirmed success`, () => {
    assert.notEqual(
      executionStagePresentation("completed", true, lang),
      executionStagePresentation("completed", false, lang)
    );
    for (const stage of stages.filter((value) => value !== "completed")) {
      assert.equal(
        executionStagePresentation(stage, true, lang),
        executionStagePresentation(stage, false, lang)
      );
    }
  });
}

test("a public conversation is never dispatched when the confirmation is refused", async () => {
  const { requestConversationVisibility } = await import(
    "@/lib/chat-visibility-ui"
  );
  const sent: string[] = [];
  const result = requestConversationVisibility({
    next: "public",
    isArabic: true,
    confirmPublic: () => false,
    request: (next) => sent.push(next),
  });
  assert.equal(result, false);
  assert.deepEqual(sent, []);
});

test("public confirmation dispatches once; private does not need confirmation", async () => {
  const { requestConversationVisibility } = await import(
    "@/lib/chat-visibility-ui"
  );
  const sent: string[] = [];
  let confirmations = 0;
  const confirmPublic = () => {
    confirmations += 1;
    return true;
  };
  for (const next of ["public", "private"] as const) {
    assert.equal(
      requestConversationVisibility({
        next,
        isArabic: false,
        confirmPublic,
        request: (value) => sent.push(value),
      }),
      true
    );
  }
  assert.equal(confirmations, 1);
  assert.deepEqual(sent, ["public", "private"]);
});
