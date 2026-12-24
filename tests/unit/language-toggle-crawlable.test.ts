import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(
  join(process.cwd(), "components/language-toggle.tsx"),
  "utf8"
);

describe("language switcher is crawlable", () => {
  it("renders an anchor, not a plain button", () => {
    expect(src).toContain("<Link");
    expect(src).not.toMatch(/<button/);
  });

  it("links the / and /ar pair with a real href", () => {
    expect(src).toContain('"/ar"');
    expect(src).toMatch(/href=\{href\}/);
  });

  it("does not call usePathname during render (static prerender safety)", () => {
    expect(src).not.toContain("usePathname");
    expect(src).toContain("useEffect");
  });

  it("keeps the visitor choice cookie and declares hrefLang", () => {
    expect(src).toContain('Cookies.set("zooka_lang", navigation.target');
    expect(src).toContain("hrefLang");
  });
});

describe("app pages switch language in place", () => {
  it("offers the other language and keeps the current page", async () => {
    const src = (await import("node:fs")).readFileSync(
      "components/language-toggle.tsx",
      "utf8"
    );
    // English: through the /en entry with next= the current page (never the /ar landing).
    expect(src).toMatch(
      /`\/en\?next=\$\{encodeURIComponent\(path \?\? "\/"\)\}`/
    );
    // Target follows the page's actual language outside the landing pair.
    expect(src).toMatch(/lang === "ar"\s*\?\s*"en"\s*:\s*"ar"/);
  });
});
