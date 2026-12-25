import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import {
  BACKGROUND_STILL_ONLY_KEY,
  canPlayBackgroundMotion,
  parseStillOnlyPreference,
  readStillOnlyPreference,
  watchBackgroundMotion,
} from "@/lib/brand/background-motion";

test("the additional preference is opt-in and separate from the saved scene", () => {
  assert.notEqual(BACKGROUND_STILL_ONLY_KEY, "zooka-bg-scene");
  assert.equal(parseStillOnlyPreference(null), false);
  assert.equal(parseStillOnlyPreference("0"), false);
  assert.equal(parseStillOnlyPreference("1"), true);
  assert.equal(parseStillOnlyPreference("true"), false);
  assert.equal(
    readStillOnlyPreference(() => "1"),
    true
  );
  assert.equal(
    readStillOnlyPreference(() => {
      throw new Error("storage blocked");
    }),
    false
  );
});

test("default motion decision allows existing clips when no constraint is reported", () => {
  assert.equal(
    canPlayBackgroundMotion({
      stillOnly: false,
      reducedMotion: false,
    }),
    true
  );
  assert.equal(
    canPlayBackgroundMotion({
      stillOnly: false,
      reducedMotion: false,
      connection: { effectiveType: "4g", saveData: false },
    }),
    true
  );
});

test("still-only overrides every permitted network condition", () => {
  assert.equal(
    canPlayBackgroundMotion({
      stillOnly: true,
      reducedMotion: false,
      connection: { effectiveType: "4g" },
    }),
    false
  );
});

test("system reduced motion is respected even if the manual preference is off", () => {
  assert.equal(
    canPlayBackgroundMotion({
      stillOnly: false,
      reducedMotion: true,
      connection: { effectiveType: "4g" },
    }),
    false
  );
});

test("data saver, explicitly metered and the existing slow-connection rules forbid motion", () => {
  for (const connection of [
    { saveData: true },
    { metered: true },
    { effectiveType: "slow-2g" },
    { effectiveType: "2g" },
    { effectiveType: "3g" },
  ]) {
    assert.equal(
      canPlayBackgroundMotion({
        stillOnly: false,
        reducedMotion: false,
        connection,
      }),
      false
    );
  }
});

test("network and motion events read updated flags; user changes refresh the same decision", () => {
  const motion = Object.assign(new EventTarget(), { matches: false });
  const connection = Object.assign(new EventTarget(), {
    saveData: false,
    effectiveType: "4g",
    metered: false,
  });
  let stillOnly = false;
  const decisions: boolean[] = [];
  const observer = watchBackgroundMotion({
    motion,
    connection,
    stillOnly: () => stillOnly,
    onDecision: (allowed) => decisions.push(allowed),
  });
  connection.saveData = true;
  connection.dispatchEvent(new Event("change"));
  connection.saveData = false;
  connection.effectiveType = "3g";
  connection.dispatchEvent(new Event("change"));
  connection.effectiveType = "4g";
  connection.dispatchEvent(new Event("change"));
  motion.matches = true;
  motion.dispatchEvent(new Event("change"));
  motion.matches = false;
  motion.dispatchEvent(new Event("change"));
  stillOnly = true;
  observer.refresh();
  stillOnly = false;
  observer.refresh();
  connection.metered = true;
  connection.dispatchEvent(new Event("change"));
  observer.stop();
  connection.dispatchEvent(new Event("change"));
  motion.dispatchEvent(new Event("change"));
  observer.refresh();
  assert.deepEqual(decisions, [
    true,
    false,
    false,
    true,
    false,
    true,
    false,
    true,
    false,
  ]);
});

test("absence of listener APIs preserves conservative or known initial decisions", () => {
  const values: boolean[] = [];
  const unknown = watchBackgroundMotion({
    stillOnly: () => false,
    onDecision: (allowed) => values.push(allowed),
  });
  unknown.stop();
  const known = watchBackgroundMotion({
    motion: { matches: false },
    connection: { saveData: false },
    stillOnly: () => false,
    onDecision: (allowed) => values.push(allowed),
  });
  known.stop();
  assert.deepEqual(values, [false, true]);
});

test("legacy motion listener is used and removed if available", () => {
  let listener: (() => void) | undefined;
  let removed = false;
  const motion = {
    matches: false,
    addListener: (callback: () => void) => {
      listener = callback;
    },
    removeListener: (callback: () => void) => {
      removed = callback === listener;
      listener = undefined;
    },
  };
  const values: boolean[] = [];
  const observer = watchBackgroundMotion({
    motion,
    stillOnly: () => false,
    onDecision: (allowed) => values.push(allowed),
  });
  motion.matches = true;
  listener?.();
  observer.stop();
  assert.equal(removed, true);
  assert.deepEqual(values, [true, false]);
});

test("source uses the independent still-only checkbox and retains scene/video controls", () => {
  const settings = readFileSync(
    new URL("../../components/settings/background-choice.tsx", import.meta.url),
    "utf8"
  );
  const background = readFileSync(
    new URL("../../components/brand/background-scene.tsx", import.meta.url),
    "utf8"
  );
  assert.match(settings, /data-testid="bg-still-only"/);
  assert.match(settings, /type="checkbox"/);
  assert.match(settings, /صور ثابتة فقط/);
  assert.match(settings, /saved in this browser only/i);
  assert.match(settings, /saveScene\(scene.id\)/);
  assert.match(settings, /saveStillOnly\(next\)/);
  assert.match(
    background,
    /window\.localStorage\.setItem\(BACKGROUND_SCENE_KEY, id\)/
  );
  assert.match(background, /BACKGROUND_STILL_ONLY_EVENT/);
  assert.match(background, /motionOk && media.mp4/);
  assert.match(background, /autoPlay/);
  assert.match(background, /muted/);
});
