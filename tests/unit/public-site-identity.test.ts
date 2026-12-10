import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { createElement, type ReactNode } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HomePage from "@/app/(chat)/page";
import DeveloperPage from "@/app/developer/page";
import { SITE_NAME, SITE_URL } from "@/lib/site";

vi.mock("@/app/(auth)/auth", () => ({ auth: async () => null }));
vi.mock("@/components/marketing/landing-page", () => ({
  LandingPage: () => null,
}));
vi.mock("@/components/marketing/site-header", () => ({
  SiteHeader: () => null,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

async function renderPage(element: ReactNode) {
  const html = new PassThrough();
  const stream = renderToPipeableStream(element, {
    onAllReady: () => stream.pipe(html),
    onShellError: (error) => html.destroy(error as Error),
  });
  const markup = await text(html);
  const schemas = Array.from(
    markup.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs),
    ([, schema]) => JSON.parse(schema)
  );
  return { markup, schemas };
}

describe("public site identity structured data", () => {
  it("identifies the canonical home page as the organization's website", async () => {
    const { schemas } = await renderPage(
      createElement(HomePage, { searchParams: Promise.resolve({}) })
    );

    expect(schemas).toEqual([
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE_NAME,
        alternateName: "ZOOKA AI",
        url: SITE_URL,
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
    ]);
  });

  it("links the developer to the organization without duplicating or conflating their identities", async () => {
    const { markup, schemas } = await renderPage(createElement(DeveloperPage));

    expect(schemas).toHaveLength(1);
    expect(schemas[0]).toMatchObject({
      "@type": "Person",
      "@id": `${SITE_URL}/developer#developer`,
      name: "Haroon",
      worksFor: { "@id": `${SITE_URL}/#organization` },
      sameAs: [
        "https://g.dev/zooka-ai",
        "https://developers.google.com/profile/u/zooka-ai",
      ],
    });
    expect(schemas[0]).not.toHaveProperty("alternateName");
    expect(markup).toContain('href="https://github.com/ZOOKA-AI"');
  });
});
