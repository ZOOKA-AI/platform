import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";

const shell = readFileSync("public/offline.html", "utf8");
const worker = readFileSync("public/sw.js", "utf8");

describe("public offline shell", () => {
  it("explains the outage and offers a bilingual retry on the same URL", () => {
    assert.match(shell, /لا يوجد اتصال بالإنترنت/);
    assert.match(shell, /<p dir="ltr" lang="en">\s*You are offline\./);
    assert.match(shell, /إعادة المحاولة/);
    assert.match(shell, /<span dir="ltr" lang="en">Retry<\/span>/);
    assert.match(
      shell,
      /<button onclick="location\.reload\(\)" type="button">/
    );
    assert.doesNotMatch(shell, /دون فقدان أي شيء/);
  });

  it("has no sign-in, external asset, storage or tracking dependency", () => {
    assert.match(shell, /<meta content="noindex" name="robots">/);
    assert.doesNotMatch(shell, /<(?:a|script|iframe|form|base)\b/i);
    assert.doesNotMatch(shell, /fetch\(|\burl\(|document\.cookie/i);
    assert.doesNotMatch(shell, /localStorage|sessionStorage|indexedDB/i);
    const assets = [...shell.matchAll(/(?:href|src)="([^"]+)"/g)];
    assert.deepEqual(
      assets.map((asset) => asset[1]),
      ["/icons/icon-192.png", "/icons/icon-192.png"]
    );
  });

  it("updates the worker bytes when the page needs a fresh precache", () => {
    const digest = createHash("sha256")
      .update(shell.replaceAll("\r\n", "\n"))
      .digest("hex");
    assert.ok(worker.includes(`// Offline SHA-256 ${digest}`));
    assert.ok(worker.includes('const OFFLINE_URL = "/offline.html";'));
    assert.ok(worker.includes("const PRECACHE = [OFFLINE_URL,"));
  });
});
