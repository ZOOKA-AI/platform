import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppOptions } from "@/components/pwa-install";
import {
  formatReleaseDate,
  listReleaseArticles,
} from "@/lib/blog/release-articles";
import { getLang } from "@/lib/i18n";
import { SITE_URL } from "@/lib/site";

interface Props {
  params: Promise<{ slug: string }>;
}
async function readRelease({ params }: Props) {
  const [{ slug }, lang] = await Promise.all([params, getLang()]);
  const release = listReleaseArticles(lang).find((item) => item.slug === slug);
  if (!release) {
    notFound();
  }
  return { release, lang };
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { release } = await readRelease(props);
  return {
    title: release.title,
    description: release.summary,
    alternates: { canonical: `${SITE_URL}/blog/releases/${release.slug}` },
    openGraph: {
      type: "article",
      title: release.title,
      description: release.summary,
      publishedTime: release.published,
    },
  };
}
async function Content(props: Props) {
  const { release, lang } = await readRelease(props);
  const ar = lang === "ar";
  return (
    <main
      className="mx-auto max-w-2xl px-5 py-14"
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
    >
      <Link className="underline underline-offset-4" href="/blog#releases">
        {ar ? "كل مقالات الإصدارات" : "All release articles"}
      </Link>
      <article className="my-8 space-y-5 leading-8">
        <time
          className="text-muted-foreground text-sm"
          dateTime={release.published}
        >
          {formatReleaseDate(release.published, lang)}
        </time>
        <h1 className="text-3xl leading-snug font-semibold">{release.title}</h1>
        <p className="text-muted-foreground text-lg">{release.summary}</p>
        {release.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </article>
      <AppOptions lang={lang} />
    </main>
  );
}
export default function Page(props: Props) {
  return (
    <Suspense fallback={null}>
      <Content {...props} />
    </Suspense>
  );
}
