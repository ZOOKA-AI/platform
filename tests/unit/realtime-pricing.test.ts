import { expect, test } from "vitest";
import {
  REALTIME_PREFERRED_MODEL,
  realtimeTokenCostMicros,
} from "@/lib/live/realtime-pricing";

const usage = {
  audioInput: 10_000,
  cachedAudioInput: 1000,
  audioOutput: 5000,
  textInput: 1000,
  cachedTextInput: 1000,
  textOutput: 1000,
  imageInput: 1000,
  cachedImageInput: 1000,
};

test("prices observed audio, text, and image token categories", () => {
  expect(realtimeTokenCostMicros(REALTIME_PREFERRED_MODEL, usage)).toBe(
    204_240
  );
});

test("rejects unknown model rates and incomplete or invalid token counts", () => {
  expect(() => realtimeTokenCostMicros("unpriced", usage)).toThrow(
    "no verified rate"
  );
  expect(() =>
    realtimeTokenCostMicros(REALTIME_PREFERRED_MODEL, {
      ...usage,
      audioInput: -1,
    })
  ).toThrow("Invalid Realtime usage");
  expect(() =>
    realtimeTokenCostMicros(REALTIME_PREFERRED_MODEL, {
      ...usage,
      audioInput: Number.NaN,
    })
  ).toThrow("Invalid Realtime usage");
});
