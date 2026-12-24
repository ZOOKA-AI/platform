interface RelatedPost {
  slug: string;
  lang: "ar" | "en";
  title: string;
  keyword: string | null;
  publishedAt: string;
}

// Ignore boilerplate that appears in nearly every article.
const genericTerms = new Set([
  "about",
  "and",
  "are",
  "automation",
  "with",
  "for",
  "from",
  "how",
  "the",
  "this",
  "what",
  "why",
  "your",
  "ai",
  "artificial",
  "intelligence",
  "zooka",
  "الي",
  "اليك",
  "عن",
  "علي",
  "عند",
  "غير",
  "في",
  "كيف",
  "لماذا",
  "لكن",
  "من",
  "هذه",
  "هذا",
  "ذكاء",
  "اصطناعي",
  "زوكا",
  "اتمته",
]);

function terms(input: string): Set<string> {
  return new Set(
    input
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\u0610-\u061a\u064b-\u065f\u0670]/gu, "")
      .replace(/ـ/gu, "")
      .replace(/[أإآٱ]/gu, "ا")
      .replace(/ى/gu, "ي")
      .replace(/ة/gu, "ه")
      .split(/[^\p{L}\p{N}]+/u)
      .map((word) => word.replace(/^(?:و)?ال(?=[\p{Script=Arabic}]{3})/u, ""))
      .filter((word) => word.length >= 2 && !genericTerms.has(word))
  );
}

function weights(post: RelatedPost): Map<string, number> {
  const weightsByTerm = new Map<string, number>();
  for (const [text, weight] of [
    [post.slug, 1],
    [post.title, 2],
    [post.keyword ?? "", 4],
  ] as const) {
    for (const term of terms(text)) {
      weightsByTerm.set(term, weight);
    }
  }
  return weightsByTerm;
}

function compareRecency(a: RelatedPost, b: RelatedPost): number {
  const difference = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  if (difference) {
    return difference;
  }
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/** Build links only from published, same-language candidates supplied by the caller. */
export function selectRelatedPosts<T extends RelatedPost>(
  current: RelatedPost,
  published: readonly T[]
): T[] {
  const currentTerms = weights(current);
  const candidates = published
    .filter((post) => post.lang === current.lang && post.slug !== current.slug)
    .map((post) => ({
      post,
      score: Array.from(weights(post)).reduce(
        (total, [term, weight]) =>
          total + Math.min(weight, currentTerms.get(term) ?? 0),
        0
      ),
    }))
    .sort((a, b) => b.score - a.score || compareRecency(a.post, b.post));

  const relevant = candidates.filter(({ score }) => score > 0);
  // Do not pad a good recommendation with weak ones; when none match, provide discovery.
  return (relevant.length ? relevant : candidates)
    .slice(0, 3)
    .map(({ post }) => post);
}
