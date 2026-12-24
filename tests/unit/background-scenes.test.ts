import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

import {
  BACKGROUND_SCENES,
  sceneById,
  sceneMedia,
} from "@/lib/brand/background-scenes";

const file = (url: string) =>
  join(process.cwd(), "public", url.replace(/^\//, ""));

test("the default scene is none, and an unknown id falls back to it", () => {
  expect(BACKGROUND_SCENES[0].id).toBe("none");
  expect(sceneMedia(sceneById(undefined))).toBeNull();
  expect(sceneById("no-such-scene").id).toBe("none");
});

test("every scene has its files on disk, a label in both languages and a light preview", () => {
  const ids = new Set<string>();
  for (const scene of BACKGROUND_SCENES) {
    expect(ids.has(scene.id)).toBe(false);
    ids.add(scene.id);
    expect(scene.ar.length).toBeGreaterThan(2);
    expect(scene.en.length).toBeGreaterThan(2);
    const media = sceneMedia(scene);
    if (!media) {
      continue;
    }
    for (const url of [media.still, media.thumb, media.mp4, media.webm]) {
      if (url) {
        expect(existsSync(file(url)), url).toBe(true);
      }
    }
    expect(statSync(file(media.thumb)).size).toBeLessThan(80 * 1024);
  }
});
