import { expect, test } from "vitest";
import {
  REALTIME_PREFERRED_MODEL,
  realtimeTokenCostMicros,
} from "@/lib/live/realtime-pricing";
import {
  parseRealtimeProviderUsage,
  projectRealtimeProviderUsageEvent,
  totalRealtimeProviderUsage,
} from "@/lib/live/realtime-provider-usage";

const event = {
  type: "response.done",
  response: {
    id: "resp_fixture",
    status: "cancelled",
    usage: {
      input_tokens: 1000,
      output_tokens: 500,
      input_token_details: {
        audio_tokens: 1000,
        cached_tokens: 100,
        cached_tokens_details: { audio_tokens: 100 },
      },
      output_token_details: { audio_tokens: 500 },
    },
  },
};

test("prices a cancelled response with cached tokens billed only once", () => {
  const result = parseRealtimeProviderUsage(event);
  expect(result.responseId).toBe("resp_fixture");
  expect(result.usage).toMatchObject({
    audioInput: 900,
    cachedAudioInput: 100,
    audioOutput: 500,
  });
  expect(realtimeTokenCostMicros(REALTIME_PREFERRED_MODEL, result.usage)).toBe(
    19_030
  );
});

test("rejects incomplete billing telemetry", () => {
  const usage = { ...event.response.usage, input_tokens: 1001 };
  expect(() =>
    parseRealtimeProviderUsage({
      ...event,
      response: { ...event.response, usage },
    })
  ).toThrow("totals do not reconcile");
});

test("sums all provider responses once, including an interrupted response", () => {
  const second = {
    ...event,
    response: { ...event.response, id: "resp_second" },
  };
  const events = [
    { type: "response.created", response: { id: event.response.id } },
    event,
    event,
    { type: "response.created", response: { id: second.response.id } },
    second,
  ].flatMap((item) => projectRealtimeProviderUsageEvent(item) ?? []);
  expect(totalRealtimeProviderUsage({ complete: true, events })).toMatchObject({
    audioInput: 1800,
    cachedAudioInput: 200,
    audioOutput: 1000,
  });
  expect(
    totalRealtimeProviderUsage({ complete: true, events: events.slice(0, -1) })
  ).toBeNull();
  expect(totalRealtimeProviderUsage({ complete: false, events })).toBeNull();
});

test("refuses conflicting duplicate usage for the same response", () => {
  const conflict = {
    ...event,
    response: {
      ...event.response,
      usage: {
        ...event.response.usage,
        output_tokens: 501,
        output_token_details: { audio_tokens: 501 },
      },
    },
  };
  const events = [
    { type: "response.created", response: { id: event.response.id } },
    event,
    conflict,
  ].flatMap((item) => projectRealtimeProviderUsageEvent(item) ?? []);
  expect(totalRealtimeProviderUsage({ complete: true, events })).toBeNull();
});
