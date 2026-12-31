import { expect, test } from "vitest";
import {
  formatReleaseDate,
  listReleaseArticles,
} from "@/lib/blog/release-articles";

test("release archive uses the same unique public slugs in both languages", () => {
  const ar = listReleaseArticles("ar"),
    en = listReleaseArticles("en");
  expect(ar.length).toBeGreaterThanOrEqual(7);
  expect(ar.map((p) => p.slug)).toEqual(en.map((p) => p.slug));
  expect(new Set(ar.map((p) => p.slug)).size).toBe(ar.length);
  for (const p of [...ar, ...en]) {
    expect(p.slug).toMatch(/^[a-z0-9-]+$/);
    expect(p.body.length).toBeGreaterThanOrEqual(2);
    expect(p.title).toBeTruthy();
    expect(p.summary).toBeTruthy();
    expect(JSON.stringify(p)).not.toMatch(
      /vercel\.app|\/deployments\/|postgresql:|\b(?:dpl_|token=)/i
    );
  }
});
test("historical releases are ordered by timestamp, including same-day releases", () => {
  const published = listReleaseArticles("en").map((p) => p.published);
  expect(published).toEqual([...published].sort().reverse());
  expect(formatReleaseDate(published[0], "en")).toMatch(/25 December 2026/);
  expect(formatReleaseDate(published[0], "ar")).toContain("ديسمبر");
});
