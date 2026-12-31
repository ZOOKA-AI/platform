import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PublicContentDirectory } from "@/components/marketing/public-content-directory";
import {
  formatReleaseDate,
  listReleaseArticles,
} from "@/lib/blog/release-articles";
import { listPublishedPosts } from "@/lib/blog/store";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { jsonLd } from "@/lib/seo/json-ld";
import { SITE_NAME, SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "المدونة | Blog",
  description:
    "مقالات ZOOKA-AI عن تشغيل الأعمال بالذكاء الاصطناعي: ربط البريد وجوجل درايف وجيت هب وأتمتة المهام اليومية. ZOOKA-AI blog on running a business with AI agents.",
  alternates: { canonical: `${SITE_URL}/blog` },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/blog`,
    title: `المدونة | ${SITE_NAME}`,
    description: "مقالات عن أتمتة الأعمال بالذكاء الاصطناعي مع ZOOKA-AI.",
  },
};

function formatDate(iso: string, ar: boolean) {
  try {
    return new Date(iso).toLocaleDateString(ar ? "ar-AE" : "en-GB", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return iso.slice(0, 10);
  }
}

async function BlogIndexContent() {
  const lang = await getLang();
  const ar = lang === "ar";
  const posts = await listPublishedPosts(60);
  const releases = listReleaseArticles(lang);

  const blogLd = {
    "@context": "https://schema.org",
    "@type": "Blog",
    name: `${SITE_NAME} Blog`,
    url: `${SITE_URL}/blog`,
    inLanguage: ["ar", "en"],
    publisher: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
    blogPost: posts.slice(0, 20).map((post) => ({
      "@type": "BlogPosting",
      headline: post.title,
      url: `${SITE_URL}/blog/${post.slug}`,
      datePublished: post.publishedAt,
      inLanguage: post.lang,
    })),
  };

  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: posts.slice(0, 20).map((post, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: `${SITE_URL}/blog/${post.slug}`,
      name: post.title,
    })),
  };

  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-10 p-6 py-16"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      <script
        // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD payload
        dangerouslySetInnerHTML={{ __html: jsonLd(blogLd) }}
        type="application/ld+json"
      />
      {posts.length > 0 && (
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD payload
          dangerouslySetInnerHTML={{ __html: jsonLd(itemList) }}
          type="application/ld+json"
        />
      )}

      <header className="flex flex-col gap-3">
        <Link
          className="text-muted-foreground text-sm hover:underline"
          href="/"
        >
          {ar ? "← رجوع إلى زوكا" : "← Back to Zooka"}
        </Link>
        <h1 className="text-3xl font-semibold">
          {ar ? "مدونة زوكا" : "Zooka Blog"}
        </h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          {ar
            ? "كيف تشغّل شركتك بمساعد ذكي ينفّذ المهام فعلاً: البريد، الملفات، التقويم، الكود، والأتمتة. مقالات عملية بدون حشو."
            : "How to run your business with an assistant that actually executes: email, files, calendar, code, and automation. Practical posts, no filler."}
        </p>
      </header>

      <section
        aria-labelledby="release-heading"
        className="bg-card scroll-mt-20 rounded-2xl border p-5"
        id="releases"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold" id="release-heading">
            {ar ? "أرشيف الإصدارات" : "Release archive"}
          </h2>
          <Link
            className="text-sm underline underline-offset-4"
            href="/changelog"
          >
            {ar ? "ما الجديد؟" : "What's new?"}
          </Link>
        </div>
        <ol className="divide-y">
          {releases.map((item) => (
            <li key={item.slug}>
              <Link
                className="group flex flex-col gap-1 py-4"
                href={`/blog/releases/${item.slug}`}
              >
                <time
                  className="text-muted-foreground text-xs"
                  dateTime={item.published}
                >
                  {formatReleaseDate(item.published, lang)}
                </time>
                <h3 className="font-semibold group-hover:underline">
                  {item.title}
                </h3>
                <p className="text-muted-foreground text-sm leading-6">
                  {item.summary}
                </p>
              </Link>
            </li>
          ))}
        </ol>
      </section>
      {posts.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {ar ? "لا توجد مقالات أخرى حاليًا." : "There are no other posts yet."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {posts.map((post) => (
            <li className="py-5 first:pt-0" key={post.slug}>
              <Link
                className="group flex flex-col gap-2"
                href={`/blog/${post.slug}`}
              >
                <div className="text-muted-foreground flex items-center gap-2 text-xs">
                  <span className="rounded-full border px-2 py-0.5">
                    {post.lang === "ar" ? "عربي" : "English"}
                  </span>
                  <time dateTime={post.publishedAt}>
                    {formatDate(post.publishedAt, post.lang === "ar")}
                  </time>
                </div>
                <h2 className="text-xl font-semibold group-hover:underline">
                  {post.title}
                </h2>
                {post.excerpt && (
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {post.excerpt}
                  </p>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <PublicContentDirectory
        currentPath="/blog"
        ecosystemLinkReady
        lang={lang}
      />

      <footer className="flex flex-wrap items-center gap-3 border-t pt-6 text-sm">
        <Link
          className="bg-primary text-primary-foreground rounded-lg px-4 py-2"
          href="/register"
        >
          {ar ? "أنشئ مساحة عملك" : "Create your workspace"}
        </Link>
        <Link className="text-muted-foreground hover:underline" href="/pricing">
          {ar ? "الأسعار" : "Pricing"}
        </Link>
        <Link
          className="text-muted-foreground hover:underline"
          href="/compare/chatgpt"
        >
          {ar ? "زوكا مقابل ChatGPT" : "Zooka vs ChatGPT"}
        </Link>
      </footer>
    </main>
  );
}

export default function BlogIndexPage() {
  // The post list is read per request, so it must sit inside a Suspense
  // boundary for the route to prerender its static shell.
  return (
    <Suspense
      fallback={
        <div className="mx-auto min-h-dvh w-full max-w-3xl p-6 py-16" />
      }
    >
      <BlogIndexContent />
    </Suspense>
  );
}
