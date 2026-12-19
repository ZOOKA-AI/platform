import { SiteHeader } from "@/components/marketing/site-header";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { getLegalPageCopy, type LegalPageId } from "@/lib/legal-copy";

export async function LegalPage({ page }: { page: LegalPageId }) {
  const lang = await getLang();
  const copy = getLegalPageCopy(lang, page);

  return (
    <>
      <SiteHeader lang={lang} />
      <main
        className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-8 p-6 py-12"
        dir={dirOf(lang)}
        lang={lang}
        style={{ fontFamily: fontOf(lang) }}
      >
        <div className="absolute end-4 top-4 z-10" />
        <article className="flex flex-col gap-6">
          <h1 className="text-3xl font-semibold">{copy.title}</h1>
          {copy.sections.map((section) => (
            <section className="flex flex-col gap-2" key={section.title}>
              <h2 className="text-xl font-medium">{section.title}</h2>
              <p className="text-muted-foreground leading-7 whitespace-pre-line">
                {section.body}
              </p>
            </section>
          ))}
        </article>
      </main>
    </>
  );
}
