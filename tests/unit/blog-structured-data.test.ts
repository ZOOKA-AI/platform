import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { createElement, type ReactElement } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import BlogPostPage from "@/app/blog/[slug]/page";
import BlogIndexPage from "@/app/blog/page";

const post = vi.hoisted(() => ({
  author: "فريق زوكا & فريق المحتوى",
  body: "مقال عن إدارة الأعمال الرقمية.",
  excerpt: "مقارنة التشغيل اليدوي & المؤتمت.",
  keyword: "أعمال رقمية",
  lang: "ar",
  publishedAt: "2026-01-02T00:00:00.000Z",
  slug: "digital-business",
  title: "دليل زوكا: الوقت < التكلفة & الجودة > الكمية",
}));

vi.mock("@/lib/blog/store", () => ({
  getPublishedPost: async () => post,
  listPublishedPosts: async () => [post],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "ar" }) }),
}));

async function structuredData(element: ReactElement): Promise<string[]> {
  const output = new PassThrough();
  const markup = text(output);
  const { pipe } = renderToPipeableStream(element, {
    onAllReady() {
      pipe(output);
    },
    onError(error) {
      output.destroy(error instanceof Error ? error : new Error(String(error)));
    },
  });
  return Array.from(
    (await markup).matchAll(
      /<script type="application\/ld\+json">(.*?)<\/script>/gs
    ),
    ([, payload]) => payload
  );
}

describe("published blog structured data", () => {
  it("preserves editable metadata in the index and item list", async () => {
    const data = await structuredData(createElement(BlogIndexPage));

    expect(data.join(" ")).not.toMatch(/[<>&]/);
    expect(data.map((payload) => JSON.parse(payload))).toMatchObject([
      { "@type": "Blog", blogPost: [{ headline: post.title }] },
      { "@type": "ItemList", itemListElement: [{ name: post.title }] },
    ]);
  });

  it("preserves editable metadata in the article and breadcrumbs", async () => {
    const data = await structuredData(
      createElement(BlogPostPage, {
        params: Promise.resolve({ slug: post.slug }),
      })
    );

    expect(data.join(" ")).not.toMatch(/[<>&]/);
    expect(data.map((payload) => JSON.parse(payload))).toMatchObject([
      {
        "@type": "BlogPosting",
        author: { name: post.author },
        description: post.excerpt,
        headline: post.title,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { position: 1 },
          { position: 2 },
          { name: post.title },
        ],
      },
    ]);
  });
});
