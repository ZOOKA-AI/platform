import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { SocialHub } from "@/components/social-hub";
import {
  FOOTER_ACCOUNTS,
  OFFICIAL_SAME_AS,
  SOCIAL_ACCOUNTS,
} from "@/lib/social-accounts";

const live = SOCIAL_ACCOUNTS.filter((a) => a.status === "live" && a.href);
const pending = SOCIAL_ACCOUNTS.filter((a) => a.status !== "live");

describe("official accounts: one linked source", () => {
  test("sameAs lists exactly the live accounts, all https, no duplicates", () => {
    expect(OFFICIAL_SAME_AS).toEqual(live.map((a) => a.href));
    expect(new Set(OFFICIAL_SAME_AS).size).toBe(OFFICIAL_SAME_AS.length);
    for (const url of OFFICIAL_SAME_AS) {
      expect(url.startsWith("https://")).toBe(true);
    }
  });

  test("a pending account is never claimed or linked", () => {
    for (const account of pending) {
      expect(account.href).toBeUndefined();
      expect(OFFICIAL_SAME_AS.join(" ")).not.toContain(account.handle);
      expect(account.note && account.noteEn).toBeTruthy();
    }
  });

  test("every footer account is a live account from the same list", () => {
    for (const account of FOOTER_ACCOUNTS) {
      expect(live).toContain(account);
    }
  });
});

describe("official accounts page rendering", () => {
  const ar = renderToStaticMarkup(createElement(SocialHub, { lang: "ar" }));
  const en = renderToStaticMarkup(createElement(SocialHub, { lang: "en" }));

  test("external profile links open safely in a new tab", () => {
    const anchors = ar.match(/<a [^>]*target="_blank"[^>]*>/g) ?? [];
    expect(anchors.length).toBe(live.length);
    for (const a of anchors) {
      expect(a).toContain('rel="me noopener noreferrer"');
    }
  });

  test("each copy button copies that account's own link (one per live account)", () => {
    expect((ar.match(/aria-label="نسخ رابط /g) ?? []).length).toBe(live.length);
    expect((en.match(/aria-label="Copy the /g) ?? []).length).toBe(live.length);
  });

  test("handles render isolated left-to-right so @ stays in front in RTL", () => {
    for (const account of SOCIAL_ACCOUNTS) {
      expect(ar).toContain(`<bdi dir="ltr">${account.handle}</bdi>`);
    }
  });

  test("Arabic and English show their own words, platform names untouched", () => {
    expect(ar).toContain("الشبكات الاجتماعية");
    expect(ar).toContain("قيد المراجعة");
    expect(ar).toContain(">نسخ<");
    expect(en).toContain("Social Networks");
    expect(en).toContain("Under review");
    expect(en).toContain(">Copy<");
    expect(en).not.toContain("قيد المراجعة");
    for (const account of live) {
      expect(ar).toContain(account.label);
      expect(en).toContain(account.label);
    }
  });

  test("touch targets: copy buttons are at least 40px tall", () => {
    expect(ar).toContain("min-h-10");
  });
});
