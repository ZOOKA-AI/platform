import type { Metadata } from "next";
import { Suspense } from "react";
import { SiteHeader } from "@/components/marketing/site-header";
import { SocialHub } from "@/components/social-hub";
import { getLang } from "@/lib/i18n";
import { OFFICIAL_SAME_AS } from "@/lib/social-accounts";

const SOCIAL_URL = "https://zooka-ai.com/social";

export const metadata: Metadata = {
  title: "الحسابات الرسمية — ZOOKA-AI",
  description:
    "كل حسابات ZOOKA-AI الرسمية في مكان واحد: الشبكات الاجتماعية، منصات المطورين، المجتمع، والدعم. All official ZOOKA-AI accounts in one place.",
  alternates: { canonical: SOCIAL_URL },
  openGraph: {
    title: "ZOOKA-AI — الحسابات الرسمية",
    description:
      "الشبكات الاجتماعية، منصات المطورين، المجتمع، والدعم — كل قنوات ZOOKA-AI الرسمية.",
    url: SOCIAL_URL,
    siteName: "ZOOKA-AI",
    type: "website",
  },
};

/** Machine-readable list of the accounts we actually own, from lib/social-accounts. */
const SAME_AS = ["https://zooka-ai.com", ...OFFICIAL_SAME_AS];

const COPY = {
  ar: {
    badge: "الحسابات الرسمية · Official Accounts",
    title: "حسابات ZOOKA-AI الرسمية",
    lead: "منظومة ذكاء اصطناعي تجمع الوكلاء الأذكياء والأتمتة وتطوير البرمجيات واستوديوهات الصور والفيديو في منصة واحدة.",
    notice:
      "هذه القائمة هي المرجع الوحيد للحسابات الرسمية. أي حساب غير مذكور هنا لا يمثّل ZOOKA-AI. للتواصل:",
    footer: "ZOOKA-AI · تقنية بإيمان، تقدّم بأخلاق ·",
  },
  en: {
    badge: "Official Accounts · الحسابات الرسمية",
    title: "Official ZOOKA-AI accounts",
    lead: "One AI platform for intelligent agents, automation, software development, and image and video studios.",
    notice:
      "This list is the only reference for official accounts. Any account not listed here does not represent ZOOKA-AI. Contact:",
    footer: "ZOOKA-AI · Technology with faith, progress with ethics ·",
  },
} as const;

// The language comes from a cookie (runtime data), so the content renders
// inside Suspense, the same pattern as the other cacheComponents pages.
export default function SocialPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <SocialContent />
    </Suspense>
  );
}

async function SocialContent() {
  const lang = (await getLang()) === "en" ? "en" : "ar";
  const c = COPY[lang];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "ZOOKA-AI",
    url: "https://zooka-ai.com",
    email: "info@zooka-ai.com",
    description:
      "ZOOKA-AI | Beyond Artificial Intelligence. AI agents, smart automation, software development, image and video studios, and integrations.",
    sameAs: SAME_AS,
  };

  return (
    <>
      <SiteHeader lang={lang} />
      <main
        className="mx-auto flex min-h-dvh w-full max-w-3xl min-w-0 flex-col gap-10 px-4 py-10 sm:px-6 sm:py-14"
        dir={lang === "ar" ? "rtl" : "ltr"}
        lang={lang}
      >
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: static JSON-LD
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
          type="application/ld+json"
        />

        <header className="flex flex-col gap-4 text-center">
          <span className="text-muted-foreground mx-auto w-fit rounded-full border px-3 py-1 text-xs">
            {c.badge}
          </span>
          <h1 className="text-2xl font-semibold sm:text-3xl">{c.title}</h1>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {c.lead}
          </p>
          <p
            className="text-muted-foreground text-sm leading-relaxed"
            dir="ltr"
            lang="en"
          >
            ZOOKA-AI | Beyond Artificial Intelligence.
          </p>
          <p className="text-muted-foreground mx-auto max-w-xl text-sm leading-relaxed">
            {c.notice}{" "}
            <a className="underline" href="mailto:info@zooka-ai.com">
              info@zooka-ai.com
            </a>
          </p>
        </header>

        <SocialHub lang={lang} />

        <footer className="text-muted-foreground border-t pt-6 text-center text-xs">
          <p>
            {c.footer}{" "}
            <a className="underline" href="https://zooka-ai.com">
              zooka-ai.com
            </a>
          </p>
        </footer>
      </main>
    </>
  );
}
