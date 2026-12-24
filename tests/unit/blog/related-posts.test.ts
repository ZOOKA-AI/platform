import { describe, expect, it } from "vitest";
import { selectRelatedPosts } from "../../../lib/blog/related";

const post = (
  slug: string,
  title: string,
  options: {
    lang?: "ar" | "en";
    keyword?: string;
    date?: string;
  } = {}
) => ({
  slug,
  title,
  lang: options.lang ?? "ar",
  keyword: options.keyword ?? null,
  publishedAt: options.date ?? "2026-12-08T05:00:00Z",
});

const current = post(
  "uae-sme",
  "الذَّكاء الاصطناعي للشركات الصغيرة في الإمارات",
  {
    keyword: "الشركات الصغيرة",
  }
);
const slugs = (items: ReturnType<typeof post>[]) =>
  items.map(({ slug }) => slug);

describe("selectRelatedPosts", () => {
  it("ranks a same-language topical link above a newer unrelated article", () => {
    const topic = post("sme-practice", "خطة للشركات الصّغيرة", {
      keyword: "شركات صغيرة",
    });
    const unrelated = post("automation", "الذكاء الاصطناعي والأتمتة", {
      date: "2026-12-09T05:00:00Z",
    });
    expect(slugs(selectRelatedPosts(current, [unrelated, topic]))).toEqual([
      "sme-practice",
    ]);
  });

  it("does not use the source article or another language as a recommendation", () => {
    const english = post("uae-news", current.title, { lang: "en" });
    expect(selectRelatedPosts(current, [current, english])).toEqual([]);
  });

  it("matches normalized Arabic diacritics, definite articles, and alef variants", () => {
    const primary = post("editorial-1", "الإمارات", { keyword: "الإمارات" });
    const peer = post("editorial-2", "اَلإِمَارَات");
    expect(slugs(selectRelatedPosts(primary, [peer]))).toEqual(["editorial-2"]);
  });

  it("uses publication date then slug as deterministic fallback tie-breakers", () => {
    const recent = post("zzz", "طرق المحاسبة", {
      date: "2026-12-09T05:00:00Z",
    });
    const a = post("alpha", "استلام الفواتير");
    const b = post("beta", "تنظيم المستندات");
    const c = post("charlie", "نصائح للعملاء");
    expect(slugs(selectRelatedPosts(current, [c, b, a, recent]))).toEqual([
      "zzz",
      "alpha",
      "beta",
    ]);
    expect(slugs(selectRelatedPosts(current, [b, recent, a, c]))).toEqual([
      "zzz",
      "alpha",
      "beta",
    ]);
  });

  it("ranks English links using their topical keywords rather than generic AI labels", () => {
    const source = post("decision-guide", "How to evaluate AI vendors", {
      lang: "en",
      keyword: "vendor evaluation",
    });
    const contract = post("contract-terms", "AI contract terms", {
      lang: "en",
      keyword: "vendor contract",
    });
    const generic = post("introduction", "What is artificial intelligence?", {
      lang: "en",
    });
    expect(slugs(selectRelatedPosts(source, [generic, contract]))).toEqual([
      "contract-terms",
    ]);
  });
});
