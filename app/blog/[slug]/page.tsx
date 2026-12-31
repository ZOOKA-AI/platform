import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { firstImageUrl, renderMarkdown } from "@/lib/blog/markdown";
import { selectRelatedPosts } from "@/lib/blog/related";
import { getPublishedPost, listPublishedPosts } from "@/lib/blog/store";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { jsonLd } from "@/lib/seo/json-ld";
import { SITE_NAME, SITE_URL } from "@/lib/site";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPublishedPost(slug);
  if (!post) {
    return { title: "Article not found" };
  }

  const url = `${SITE_URL}/blog/${post.slug}`;
  // The article's own cover, so a shared link previews the same image the page opens with.
  const cover = firstImageUrl(post.body);
  return {
    title: post.title,
    description: post.excerpt ?? undefined,
    keywords: post.keyword ? [post.keyword] : undefined,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      url,
      title: post.title,
      description: post.excerpt ?? undefined,
      publishedTime: post.publishedAt,
      siteName: SITE_NAME,
      locale: post.lang === "ar" ? "ar_AR" : "en_US",
      ...(cover ? { images: [{ url: cover, alt: post.title }] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description: post.excerpt ?? undefined,
      ...(cover ? { images: [cover] } : {}),
    },
  };
}

async function BlogPostContent({ params }: PageProps) {
  const { slug } = await params;
  const post = await getPublishedPost(slug);
  if (!post) {
    notFound();
  }

  const uiLang = await getLang();
  const ar = uiLang === "ar";
  const all = await listPublishedPosts(60);
  const related = selectRelatedPosts(post, all);

  const articleLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": `${SITE_URL}/blog/${post.slug}`,
    },
    headline: post.title,
    description: post.excerpt ?? undefined,
    inLanguage: post.lang,
    datePublished: post.publishedAt,
    dateModified: post.publishedAt,
    ...(firstImageUrl(post.body) ? { image: firstImageUrl(post.body) } : {}),
    author: {
      "@type": "Organization",
      name: post.author ?? SITE_NAME,
      url: SITE_URL,
    },
    publisher: {
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
      logo: { "@type": "ImageObject", url: `${SITE_URL}/icon` },
    },
    ...(post.keyword ? { keywords: post.keyword } : {}),
  };

  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "ZOOKA-AI", item: SITE_URL },
      {
        "@type": "ListItem",
        position: 2,
        name: "Blog",
        item: `${SITE_URL}/blog`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: post.title,
        item: `${SITE_URL}/blog/${post.slug}`,
      },
    ],
  };

  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-8 p-6 py-16"
      dir={dirOf(post.lang)}
      lang={post.lang}
      style={{ fontFamily: fontOf(post.lang) }}
    >
      <script
        // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD payload
        dangerouslySetInnerHTML={{ __html: jsonLd(articleLd) }}
        type="application/ld+json"
      />
      <script
        // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD payload
        dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbs) }}
        type="application/ld+json"
      />

      <nav className="text-muted-foreground text-sm">
        <Link className="hover:underline" href="/blog">
          {ar ? "مدونة زوكا" : "Zooka Blog"}
        </Link>
        <span className="mx-2">/</span>
        <span>{post.lang === "ar" ? "مقال" : "Article"}</span>
      </nav>

      <header className="flex flex-col gap-3">
        <h1 className="text-3xl leading-tight font-semibold">{post.title}</h1>
        <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-sm">
          <time dateTime={post.publishedAt}>
            {new Date(post.publishedAt).toLocaleDateString(
              post.lang === "ar" ? "ar-AE" : "en-GB",
              {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: "UTC",
              }
            )}
          </time>
          <span>·</span>
          <span>{post.author ?? SITE_NAME}</span>
          {post.keyword && (
            <>
              <span>·</span>
              <span className="rounded-full border px-2 py-0.5 text-xs">
                {post.keyword}
              </span>
            </>
          )}
        </div>
      </header>

      <article className="flex flex-col gap-4 text-[0.95rem] leading-7">
        {renderMarkdown(post.body)}
      </article>

      <aside className="flex flex-col gap-3 rounded-2xl border p-5">
        <h2 className="text-lg font-semibold">
          {ar ? "جرّب زوكا على مهمة حقيقية" : "Try Zooka on a real task"}
        </h2>
        <p className="text-muted-foreground text-sm leading-relaxed">
          {ar
            ? "أنشئ حسابًا مجانيًا لربط الخدمات المتاحة وقراءة بياناتها في المحادثة. المحادثة للقراءة فقط؛ تنفيذ الإجراءات على الموصلات يحتاج وضع الوكيل بخطة مدفوعة."
            : "Create a free account to connect available services and read their data in Chat. Chat is read-only; connector actions require Agent mode on a paid plan."}
        </p>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link
            className="bg-primary text-primary-foreground rounded-lg px-4 py-2"
            href="/"
          >
            {ar ? "ابدأ مجاناً" : "Start free"}
          </Link>
          <Link
            className="text-muted-foreground px-2 py-2 hover:underline"
            href="/pricing"
          >
            {ar ? "الأسعار" : "Pricing"}
          </Link>
        </div>
      </aside>

      {related.length > 0 && (
        <section className="flex flex-col gap-3 border-t pt-6">
          <h2 className="text-lg font-semibold">
            {post.lang === "ar" ? "اقرأ أيضاً" : "Read next"}
          </h2>
          <ul className="flex flex-col gap-2 text-sm">
            {related.map((item) => (
              <li key={item.slug}>
                <Link className="hover:underline" href={`/blog/${item.slug}`}>
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

export default function BlogPostPage({ params }: PageProps) {
  // generateMetadata already resolved the slug; the body still reads the
  // database per request, so keep it inside Suspense for prerendering.
  return (
    <Suspense
      fallback={
        <div className="mx-auto min-h-dvh w-full max-w-3xl p-6 py-16" />
      }
    >
      <BlogPostContent params={params} />
    </Suspense>
  );
}
