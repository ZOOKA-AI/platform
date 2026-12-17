import { describe, expect, it } from "vitest";
import { safeCallbackPath } from "@/lib/auth/safe-callback";
import { languageEntry } from "@/lib/i18n-entry";

describe("language entry points", () => {
  it("sets the language cookie and redirects to home for /en", () => {
    const res = languageEntry("en", new Request("https://zooka-ai.com/en"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://zooka-ai.com/");
    expect(res.cookies.get("zooka_lang")?.value).toBe("en");
  });

  it("keeps the requested path for /en/pricing", () => {
    const res = languageEntry(
      "en",
      new Request("https://zooka-ai.com/en/pricing"),
      ["pricing"]
    );
    expect(res.headers.get("location")).toBe("https://zooka-ai.com/pricing");
  });

  it("supports Arabic and honours a safe next parameter", () => {
    const res = languageEntry(
      "ar",
      new Request("https://zooka-ai.com/en?next=/workspace/agent")
    );
    expect(res.cookies.get("zooka_lang")?.value).toBe("ar");
    expect(res.headers.get("location")).toBe(
      "https://zooka-ai.com/workspace/agent"
    );
  });

  it("refuses an off-site next parameter", () => {
    const res = languageEntry(
      "en",
      new Request("https://zooka-ai.com/en?next=//evil.example/x")
    );
    expect(res.headers.get("location")).toBe("https://zooka-ai.com/");
  });
});

describe("language switches preserve auth navigation", () => {
  it.each([
    "/register",
    "/register?plan=pro",
    "/login",
    "/login?callbackUrl=%2Fworkspace%2Fprojects%3Fview%3Dlist",
  ])("keeps %s on the preview origin", (destination) => {
    const requestUrl = new URL("/en", "https://preview.zooka.example");
    requestUrl.searchParams.set("next", destination);

    const res = languageEntry("en", new Request(requestUrl));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      new URL(destination, requestUrl.origin).href
    );
    expect(res.cookies.get("zooka_lang")?.value).toBe("en");
  });

  it.each(["/login", "/login?callbackUrl=%2Fworkspace", "/register"])(
    "still rejects %s as a post-sign-in callback",
    (destination) => {
      expect(safeCallbackPath(destination)).toBe(null);
    }
  );

  it("retains valid post-sign-in workspace destinations", () => {
    expect(safeCallbackPath("/workspace/projects?view=list#recent")).toBe(
      "/workspace/projects?view=list#recent"
    );
  });
});

describe("language destinations remain same-origin", () => {
  it.each([
    "//evil.example/path",
    "/\\evil.example/path",
    "/\t/evil.example/path",
    "/\n/evil.example/path",
    "/\u0000/evil.example/path",
    "/\u007f/evil.example/path",
    "https://evil.example/path",
    "javascript:alert(1)",
    "register",
    `/${"x".repeat(2048)}`,
  ])("refuses an unsafe next destination %j", (destination) => {
    const requestUrl = new URL("/en", "https://preview.zooka.example");
    requestUrl.searchParams.set("next", destination);

    const res = languageEntry("en", new Request(requestUrl));

    expect(res.headers.get("location")).toBe("https://preview.zooka.example/");
    expect(res.cookies.get("zooka_lang")?.value).toBe("en");
    expect(safeCallbackPath(destination)).toBe(null);
  });

  it.each([
    { label: "backslash", segments: ["\\evil.example"] },
    { label: "double slash", segments: ["", "evil.example"] },
    { label: "tab", segments: ["\t", "evil.example"] },
    { label: "newline", segments: ["\n", "evil.example"] },
    { label: "oversized path", segments: ["x".repeat(2048)] },
  ])("refuses $label in the catch-all fallback", ({ segments }) => {
    const res = languageEntry(
      "en",
      new Request("https://preview.zooka.example/en/path"),
      segments
    );

    expect(res.headers.get("location")).toBe("https://preview.zooka.example/");
  });

  it("keeps a safe catch-all destination when next is rejected", () => {
    const res = languageEntry(
      "en",
      new Request(
        "https://preview.zooka.example/en/pricing?next=//evil.example"
      ),
      ["pricing"]
    );

    expect(res.headers.get("location")).toBe(
      "https://preview.zooka.example/pricing"
    );
  });
});
