import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("sign-in keeps the destination, safely", async () => {
  const { safeCallbackPath } = await import("@/lib/auth/safe-callback");

  test("same-site paths are kept, with their query", () => {
    assert.equal(safeCallbackPath("/workspace/agents"), "/workspace/agents");
    assert.equal(
      safeCallbackPath("/settings/integrations?tab=mcp"),
      "/settings/integrations?tab=mcp"
    );
  });

  test("open redirects are refused", () => {
    for (const bad of [
      "https://evil.com",
      "//evil.com",
      "/\\evil.com",
      "/\t/evil.com",
      "/\n/evil.com",
      "javascript:alert(1)",
      "",
      null,
      undefined,
      "/login",
      "/login?callbackUrl=/x",
    ]) {
      assert.equal(
        safeCallbackPath(bad as string | null | undefined),
        null,
        String(bad)
      );
    }
  });
});

describe("language entry cannot be used as an open redirect", async () => {
  const { languageEntry } = await import("@/lib/i18n-entry");
  test("next=/\\evil.com and tab tricks stay on the site", () => {
    for (const next of [
      "/\\evil.com",
      "/\t/evil.com",
      "//evil.com",
      "https://evil.com",
    ]) {
      const res = languageEntry(
        "en",
        new Request(`https://zooka-ai.com/en?next=${encodeURIComponent(next)}`)
      );
      assert.equal(
        new URL(res.headers.get("location") ?? "").host,
        "zooka-ai.com",
        next
      );
    }
    const ok = languageEntry(
      "ar",
      new Request("https://zooka-ai.com/ar?next=%2Fpricing")
    );
    assert.equal(
      new URL(ok.headers.get("location") ?? "").pathname,
      "/pricing"
    );
  });
});
