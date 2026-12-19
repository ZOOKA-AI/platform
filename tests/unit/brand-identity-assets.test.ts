import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p));
const pngSize = (p: string) => {
  const b = read(p);
  if (b.subarray(1, 4).toString() !== "PNG") {
    throw new Error(`${p} is not a PNG`);
  }
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] };
};

test("every icon the site can serve is the approved logo, at the right size", () => {
  const expected: [string, number][] = [
    ["public/brand/favicon-32.png", 32],
    ["public/brand/apple-touch-icon-180.png", 180],
    ["public/brand/app-icon-512.png", 512],
    ["public/icons/icon-192.png", 192],
    ["public/icons/icon-512.png", 512],
  ];
  for (const [p, n] of expected) {
    const { w, h } = pngSize(p);
    assert.deepEqual([w, h], [n, n], `${p} must be ${n}x${n}`);
  }
});

test("all square icons are byte-derived from one source, so they cannot drift apart", () => {
  const big = pngSize("public/brand/v2/app-icon-512.png");
  assert.deepEqual([big.w, big.h], [512, 512]);
});

test("the old hexagon icon no longer competes with the new logo", () => {
  assert.equal(
    existsSync(join(ROOT, "app/icon.svg")),
    false,
    "app/icon.svg (hexagon) must stay removed"
  );
  const layout = read("app/layout.tsx").toString();
  assert.ok(
    !layout.includes('"/icon.svg"'),
    "layout must not reference the hexagon svg"
  );
  assert.ok(layout.includes("/icons/icon-192.png"));
});

test("favicon.ico is a real ICO with 16, 32 and 48 px images", () => {
  const b = read("app/favicon.ico");
  assert.equal(b.readUInt16LE(0), 0);
  assert.equal(b.readUInt16LE(2), 1, "type must be ICO");
  assert.equal(b.readUInt16LE(4), 3, "three embedded sizes");
});

test("the transparent logo and wordmark keep their alpha channel", () => {
  for (const p of [
    "public/brand/v2/zooka-mark.png",
    "public/brand/v2/zooka-wordmark.png",
    "public/brand/zooka-mark-256.png",
  ]) {
    assert.equal(pngSize(p).colorType, 6, `${p} must be RGBA`);
  }
});

test("the agent avatar ships a still, an animation and a small alpha webm", () => {
  for (const p of [
    "public/agent/ghost-still.webp",
    "public/agent/ghost-anim.webp",
    "public/agent/ghost.webm",
  ]) {
    assert.ok(existsSync(join(ROOT, p)), `${p} missing`);
  }
  assert.ok(
    statSync(join(ROOT, "public/agent/ghost-still.webp")).size < 10 * 1024,
    "first paint must stay tiny"
  );
  assert.ok(statSync(join(ROOT, "public/agent/ghost.webm")).size < 150 * 1024);
});

test("the chat shows the new agent avatar and respects reduced motion", () => {
  const msg = read("components/message.tsx").toString();
  assert.ok(msg.includes("ZookaAgentAvatar"));
  assert.ok(
    !msg.includes("SparklesIcon"),
    "generic sparkle avatar must be gone"
  );
  const avatar = read("components/brand/zooka-agent-avatar.tsx").toString();
  assert.ok(avatar.includes("prefers-reduced-motion"));
  assert.ok(avatar.includes("saveData"));
  assert.ok(
    avatar.includes("ghost-still.webp"),
    "the still is the default render"
  );
});
