import { afterEach, expect, test, vi } from "vitest";
import { speakText, stopSpeaking } from "@/hooks/use-voice-mode";

afterEach(() => {
  stopSpeaking();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("opening the microphone can interrupt pending playback before voices load", () => {
  vi.useFakeTimers();
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => [],
    cancel: vi.fn(),
    speak: vi.fn(),
  });
  vi.stubGlobal("window", { speechSynthesis: synth, setTimeout, clearTimeout });

  expect(speakText("أهلاً بك", "ar")).toBe(true);
  stopSpeaking();
  synth.dispatchEvent(new Event("voiceschanged"));
  vi.advanceTimersByTime(500);

  expect(synth.speak).not.toHaveBeenCalled();
});
