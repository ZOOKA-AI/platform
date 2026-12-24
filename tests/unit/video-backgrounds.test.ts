import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

import {
  CLIP_CONTENT,
  CLIP_TONES,
  clipAssets,
  slotBackground,
  VIDEO_BACKGROUNDS,
  VIDEO_CLIP_IDS,
  VIDEO_SLOTS,
} from "@/lib/brand/video-backgrounds";

const ROOT = process.cwd();
const file = (url: string) => join(ROOT, "public", url.replace(/^\//, ""));

test("every clip has an mp4, a webm and a poster on disk", () => {
  const missing: string[] = [];
  for (const clip of VIDEO_CLIP_IDS) {
    const { mp4, webm, poster } = clipAssets(clip);
    for (const url of [mp4, webm, poster]) {
      if (!existsSync(file(url))) {
        missing.push(url);
      }
    }
  }
  assert.deepEqual(missing, [], `missing clip assets: ${missing.join(", ")}`);
});

test("no clip is heavier than the mobile budget", () => {
  const tooBig = VIDEO_CLIP_IDS.filter((clip) => {
    const { mp4, webm, poster } = clipAssets(clip);
    return [mp4, webm, poster].some(
      (url) => statSync(file(url)).size > 700 * 1024
    );
  });
  assert.deepEqual(tooBig, [], `clips over 700 kB: ${tooBig.join(", ")}`);
});

test("the poster is always small, because it is the first paint", () => {
  for (const clip of VIDEO_CLIP_IDS) {
    const size = statSync(file(clipAssets(clip).poster)).size;
    assert.ok(size < 60 * 1024, `${clip} poster is ${size} bytes`);
  }
});

test("every slot is assigned, and an unassigned slot renders nothing", () => {
  for (const slot of VIDEO_SLOTS) {
    assert.ok(slot in VIDEO_BACKGROUNDS, `${slot} has no assignment`);
  }
  assert.equal(
    VIDEO_BACKGROUNDS.chat.clip,
    null,
    "chat stays a plain dark surface"
  );
  assert.equal(slotBackground("chat"), null);
  const studio = slotBackground("studio");
  assert.ok(
    studio && studio.clip === "light-warm" && studio.mp4.endsWith(".mp4")
  );
});

test("no ghost-kitchen clip sits behind the wallet, the sign-in form or the hero", () => {
  for (const slot of ["wallet", "auth", "marketing-hero"] as const) {
    const clip = VIDEO_BACKGROUNDS[slot].clip;
    assert.ok(clip, `${slot} has a clip`);
    assert.ok(
      !/ghost/.test(CLIP_CONTENT[clip]),
      `${slot} shows the ghost: ${CLIP_CONTENT[clip]}`
    );
  }
});

test("an assignment that is not confirmed says so", () => {
  for (const slot of VIDEO_SLOTS) {
    const assignment = VIDEO_BACKGROUNDS[slot];
    if (assignment.clip === null) {
      continue;
    }
    assert.equal(typeof assignment.confirmed, "boolean");
    assert.ok(assignment.rationale.length > 10, `${slot} needs a rationale`);
  }
});

test("the manifest matches the tones the registry documents", () => {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "public/videos/identity/manifest.json"), "utf8")
  ) as Record<string, { width: number; height: number; audio: boolean }>;
  assert.deepEqual(Object.keys(manifest).sort(), [...VIDEO_CLIP_IDS].sort());
  for (const [name, entry] of Object.entries(manifest)) {
    assert.equal(entry.width, 464, `${name} width`);
    assert.equal(entry.audio, false, `${name} must stay silent`);
  }
  assert.equal(Object.keys(CLIP_TONES).length, VIDEO_CLIP_IDS.length);
});
