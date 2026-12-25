import Link from "next/link";
import type { Lang } from "@/lib/i18n";
import {
  getPublicContentGroups,
  publicDeveloperReferences,
} from "@/lib/marketing/public-content-directory";

const kinds = {
  public: { ar: "عام", en: "Public" },
  "local-preview": { ar: "معاينة محلية", en: "Local preview" },
  "sign-in": { ar: "يتطلب الدخول", en: "Sign-in required" },
} as const;

/** Public route directory. No account reads, embeds, external media, or work actions. */
export function PublicContentDirectory({
  lang,
  currentPath,
  ecosystemLinkReady = false,
}: {
  lang: Lang;
  currentPath?: string;
  ecosystemLinkReady?: boolean;
}) {
  const ar = lang === "ar";
  const groups = getPublicContentGroups(currentPath, ecosystemLinkReady);

  return (
    <section
      aria-label={ar ? "دليل صفحات زوكا" : "Zooka page directory"}
      className="rounded-2xl border p-4 sm:p-6"
      data-testid="public-content-directory"
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
    >
      <header className="mb-4 space-y-1">
        <h2 className="text-xl font-semibold">
          {ar ? "إليك ما يمكنك استكشافه" : "Explore more"}
        </h2>
        <p className="text-muted-foreground text-sm">
          {ar
            ? "صفحات عامة ومعاينات وروابط واضحة لمساحة العمل."
            : "Public pages, previews and clearly marked workspace access."}
        </p>
      </header>
      <nav aria-label={ar ? "روابط الاستكشاف" : "Explore links"}>
        <div className="grid gap-4 sm:grid-cols-2">
          {groups.map((group) => (
            <div className="min-w-0 space-y-2" key={group.id}>
              <h3 className="font-medium">{group.title[lang]}</h3>
              <ul className="space-y-2">
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      className="hover:bg-muted flex min-h-11 min-w-0 items-start gap-3 rounded-xl border p-3 focus-visible:outline-2 focus-visible:outline-offset-2"
                      href={link.href}
                      prefetch={false}
                    >
                      {link.poster && (
                        /* biome-ignore lint/performance/noImgElement: existing static local poster, no dynamic image service */
                        <img
                          alt=""
                          className="h-14 w-24 shrink-0 rounded-md object-cover"
                          decoding="async"
                          height={720}
                          loading="lazy"
                          src={link.poster}
                          width={1280}
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-medium break-words">
                          {link.title[lang]}
                        </p>
                        <p className="text-muted-foreground text-xs break-words">
                          {link.detail[lang]}
                        </p>
                        <span className="text-muted-foreground inline-flex rounded-full border px-2 py-0.5 text-xs">
                          {kinds[link.kind][lang]}
                        </span>
                      </div>
                      <span
                        aria-hidden="true"
                        className="text-muted-foreground shrink-0"
                      >
                        {ar ? "←" : "→"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-5 space-y-2 border-t pt-4">
          <h3 className="font-medium">
            {ar ? "مراجع المطوّر الخارجية" : "External developer references"}
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {publicDeveloperReferences.map((reference) => (
              <li key={reference.href}>
                <a
                  className="hover:bg-muted flex min-h-11 min-w-0 items-start gap-3 rounded-xl border p-3 focus-visible:outline-2 focus-visible:outline-offset-2"
                  href={reference.href}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium break-words">
                      {reference.title[lang]}
                    </p>
                    <p className="text-muted-foreground text-xs break-words">
                      {reference.detail[lang]}
                    </p>
                    <span className="text-muted-foreground inline-flex rounded-full border px-2 py-0.5 text-xs">
                      {ar ? "رابط خارجي" : "External link"}
                    </span>
                  </div>
                  <span
                    aria-hidden="true"
                    className="text-muted-foreground shrink-0"
                  >
                    ↗
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>
    </section>
  );
}
