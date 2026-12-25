import type { Metadata } from "next";
import { Suspense } from "react";
import { BrandLinkProfile } from "@/components/marketing/brand-link-profile";
import { SocialHub } from "@/components/social-hub";
import { getLang } from "@/lib/i18n";
import {
  getBrandLinkProfile,
  profileCanonicalUrl,
} from "@/lib/marketing/brand-link-profiles";
import { OFFICIAL_SAME_AS } from "@/lib/social-accounts";

const foundProfile = getBrandLinkProfile("zooka");
if (!foundProfile) {
  throw new Error("Missing ZOOKA link profile");
}
const profile = foundProfile;

const SOCIAL_URL = profileCanonicalUrl(profile.slug);
const SOCIAL_TITLE = `${profile.title.ar} | ${profile.title.en} — الحسابات الرسمية`;
const SOCIAL_DESCRIPTION = `${profile.bio.ar} ${profile.bio.en}`;

export const metadata: Metadata = {
  title: SOCIAL_TITLE,
  description: SOCIAL_DESCRIPTION,
  alternates: { canonical: SOCIAL_URL },
  openGraph: {
    title: SOCIAL_TITLE,
    description: SOCIAL_DESCRIPTION,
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
      <script
        // biome-ignore lint/security/noDangerouslySetInnerHtml: static JSON-LD
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        type="application/ld+json"
      />
      <BrandLinkProfile
        extra={
          <>
            <p className="mb-2 text-xs leading-relaxed">
              {c.notice}{" "}
              <a className="underline" href="mailto:info@zooka-ai.com">
                info@zooka-ai.com
              </a>
            </p>
            <SocialHub compact lang={lang} />
          </>
        }
        lang={lang}
        profile={profile}
      />
    </>
  );
}
