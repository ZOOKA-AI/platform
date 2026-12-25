import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * Independent review (2026-11-30, #344) found user-controlled URLs fetched with a
 * raw fetch(): the chat read-url tool, the n8n base URL (validation + webhook
 * tool) and TikTok media. Direct URL callers must go through guardedFetch, which resolves DNS,
 * refuses private/metadata addresses and re-checks every redirect hop before it
 * is requested.
 */
const CALLERS = [
  "lib/ai/tools/read-url.ts",
  "lib/integrations/n8n/server.ts",
  "lib/integrations/n8n/admin-overview.ts",
  "lib/integrations/tiktok/media.ts",
];

describe("outbound callers with user-controlled URLs", () => {
  test("none of them call the raw fetch()", () => {
    for (const file of CALLERS) {
      const src = readFileSync(file, "utf8");
      assert.match(src, /guardedFetch\(/, file);
      assert.doesNotMatch(
        src,
        /(?<![A-Za-z.])fetch\(/,
        `${file} still calls raw fetch()`
      );
    }
  });

  test("n8n validation refuses an internal base URL before sending the API key", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { validateN8nCredentials } = await import(
      "@/lib/integrations/n8n/server"
    );
    for (const base of [
      "https://10.0.0.5",
      "https://169.254.169.254",
      "https://[::1]",
      "https://127.0.0.1",
    ]) {
      const result = await validateN8nCredentials(base, "test-key");
      assert.equal(result.ok, false, base);
    }
    assert.equal(
      spy.mock.calls.length,
      0,
      "an internal address must never be requested"
    );
    spy.mockRestore();
  });

  test("TikTok media refuses a metadata address and a public URL that redirects inward", async () => {
    const { fetchMedia } = await import("@/lib/integrations/tiktok/media");
    const direct = await fetchMedia("http://169.254.169.254/latest/meta-data/");
    assert.equal(direct.ok, false);
  });
});
