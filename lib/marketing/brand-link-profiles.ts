import type { Lang } from "@/lib/i18n";
import { ecosystemDestinations } from "@/lib/marketing/ecosystem";
import { publicDeveloperReferences } from "@/lib/marketing/public-content-directory";
import { SITE_URL } from "@/lib/site";
import { SOCIAL_ACCOUNTS } from "@/lib/social-accounts";

type Text = Record<Lang, string>;
export type BrandLinkIcon =
  | "website"
  | "book"
  | "message"
  | "phone"
  | "social"
  | "developer"
  | "video"
  | "work";

export interface BrandProfileLink {
  id: string;
  href: string;
  label: Text;
  detail?: Text;
  icon: BrandLinkIcon;
  iconPath?: string;
  tone: "blue" | "green" | "rose" | "gold" | "violet" | "slate";
}

/** ZOOKA retains its existing canonical social page; four siblings get new link pages. */
export const BRAND_PROFILE_PATHS = {
  zooka: "/social",
  royal: "/links/royal",
  abrar: "/links/abrar",
  quran: "/links/quran",
  zekr: "/links/zekr",
} as const;

export type BrandSlug = keyof typeof BRAND_PROFILE_PATHS;
export const BRAND_PROFILE_SLUGS: readonly BrandSlug[] = [
  "zooka",
  "royal",
  "abrar",
  "quran",
  "zekr",
];
export const SECONDARY_PROFILE_SLUGS = [
  "royal",
  "abrar",
  "quran",
  "zekr",
] as const;

export interface BrandLinkProfileData {
  slug: BrandSlug;
  title: Text;
  monogram: string;
  bio: Text;
  note?: Text;
  officialSite: string;
  links: readonly BrandProfileLink[];
}

function destination(id: "royal" | "abrar" | "zekr") {
  const app = ecosystemDestinations.find((item) => item.id === id);
  if (!app) {
    throw new Error("Missing ecosystem destination");
  }
  return app;
}
const royal = destination("royal");
const abrar = destination("abrar");
const zekr = destination("zekr");
if (!("secondaryLink" in zekr) || !zekr.secondaryLink) {
  throw new Error("Missing canonical Quran destination");
}
const quran = zekr.secondaryLink.href;

function socialIcon(id: string) {
  const path = SOCIAL_ACCOUNTS.find((account) => account.id === id)?.path;
  return path ? { iconPath: path } : {};
}
const socialTones: Record<string, BrandProfileLink["tone"]> = {
  youtube: "rose",
  instagram: "rose",
  facebook: "blue",
  linkedin: "blue",
  x: "slate",
  tiktok: "slate",
  telegram: "blue",
  github: "violet",
};

/** Read the existing account registry, never turn a pending account into an official link. */
export function zookaProfileSocialLinks(): BrandProfileLink[] {
  return [
    "youtube",
    "instagram",
    "linkedin",
    "facebook",
    "x",
    "tiktok",
    "telegram",
    "github",
  ].flatMap((id) => {
    const account = SOCIAL_ACCOUNTS.find((item) => item.id === id);
    if (!account || account.status !== "live" || !account.href) {
      return [];
    }
    return [
      {
        id: account.id,
        href: account.href,
        label: { ar: account.label, en: account.label },
        detail: { ar: account.handle, en: account.handle },
        icon: "social" as const,
        iconPath: account.path,
        tone: socialTones[id] ?? "slate",
      },
    ];
  });
}

const developerReference = publicDeveloperReferences.find(
  (reference) => reference.href === "https://g.dev/zooka-ai"
);

function developerReferenceLinks(): BrandProfileLink[] {
  return developerReference
    ? [
        {
          id: "gdev-reference",
          href: developerReference.href,
          label: {
            ar: "مرجع المطوّر على Google",
            en: "Google developer reference",
          },
          detail: {
            ar: "رابط خارجي حدده المالك؛ قد يتطلب تسجيل الدخول إلى Google.",
            en: "Owner-supplied external reference; Google sign-in may be required.",
          },
          icon: "developer",
          tone: "gold",
        },
      ]
    : [];
}

const official = (
  id: string,
  href: string,
  label: Text,
  detail?: Text,
  icon: BrandLinkIcon = "website",
  tone: BrandProfileLink["tone"] = "blue"
): BrandProfileLink => ({
  id,
  href,
  label,
  ...(detail ? { detail } : {}),
  icon,
  tone,
});

const PROFILES: Record<BrandSlug, BrandLinkProfileData> = {
  zooka: {
    slug: "zooka",
    title: { ar: "زوكا AI", en: "ZOOKA-AI" },
    monogram: "Z",
    bio: {
      ar: "كل روابط زوكا الرسمية في مكان واحد: الوكلاء والذكاء الاصطناعي والأدوات والمحتوى.",
      en: "ZOOKA's links in one place: agents, AI tools, and learning resources.",
    },
    note: {
      ar: "الحسابات الرسمية من دليل زوكا. التطبيقات والخدمات مستقلة، ولا توجد جلسة تسجيل دخول مشتركة.",
      en: "Official accounts come from ZOOKA's directory. Apps and services remain independent; there is no shared sign-in.",
    },
    officialSite: SITE_URL,
    links: [
      official(
        "website",
        SITE_URL,
        { ar: "الموقع الرسمي", en: "Official website" },
        { ar: "zooka-ai.com", en: "zooka-ai.com" }
      ),
      official(
        "explore",
        "/explore",
        { ar: "اكتشف المنظومة", en: "Explore the ecosystem" },
        undefined,
        "website",
        "green"
      ),
      official(
        "blog",
        "/blog",
        { ar: "المقالات والأدلة", en: "Articles and guides" },
        undefined,
        "book",
        "violet"
      ),
      official(
        "tv",
        "/tv",
        { ar: "زوكا TV", en: "ZOOKA TV" },
        undefined,
        "video",
        "rose"
      ),
      official(
        "workspace",
        "/login",
        { ar: "تسجيل الدخول إلى مساحة العمل", en: "Sign in to your workspace" },
        { ar: "يتطلب حساب زوكا", en: "ZOOKA account required" },
        "work",
        "slate"
      ),
      ...zookaProfileSocialLinks(),
      ...developerReferenceLinks(),
    ],
  },
  royal: {
    slug: "royal",
    title: { ar: "رويال هارون", en: "Royal Haroon" },
    monogram: "R",
    bio: {
      ar: "خدمات التنظيف والتواصل للاستفسار عن الخدمة والمواعيد.",
      en: "Cleaning services and direct service inquiries.",
    },
    officialSite: royal.href,
    links: [
      official("website", royal.href, {
        ar: "موقع رويال هارون",
        en: "Royal Haroon website",
      }),
      official(
        "whatsapp",
        "https://wa.me/971563177803",
        { ar: "واتساب رويال", en: "Royal WhatsApp" },
        { ar: "+971 56 317 7803", en: "+971 56 317 7803" },
        "message",
        "green"
      ),
      official(
        "phone",
        "tel:+971563177803",
        { ar: "اتصال برويال", en: "Call Royal" },
        { ar: "+971 56 317 7803", en: "+971 56 317 7803" },
        "phone"
      ),
      {
        ...official(
          "instagram",
          "https://www.instagram.com/royal_cleaning_uae/",
          { ar: "Instagram", en: "Instagram" },
          { ar: "@royal_cleaning_uae", en: "@royal_cleaning_uae" },
          "social",
          "rose"
        ),
        ...socialIcon("instagram"),
      },
    ],
  },
  abrar: {
    slug: "abrar",
    title: { ar: "أبرار العقارية", en: "Abrar Homes" },
    monogram: "A",
    bio: {
      ar: "أبرار للتسويق العقاري وطلبات المعاينة في مصر.",
      en: "Real estate marketing and viewing inquiries in Egypt.",
    },
    officialSite: abrar.href,
    links: [
      official(
        "website",
        abrar.href,
        { ar: "موقع أبرار العقارية", en: "Abrar Homes website" },
        undefined,
        "website",
        "green"
      ),
      official(
        "whatsapp",
        "https://wa.me/201019635556",
        { ar: "واتساب أبرار", en: "Abrar WhatsApp" },
        { ar: "+20 10 1963 5556", en: "+20 10 1963 5556" },
        "message",
        "green"
      ),
      official(
        "phone",
        "tel:+201019635556",
        { ar: "اتصال بأبرار", en: "Call Abrar" },
        { ar: "+20 10 1963 5556", en: "+20 10 1963 5556" },
        "phone"
      ),
      {
        ...official(
          "facebook",
          "https://www.facebook.com/profile.php?id=61574052772390",
          { ar: "صفحة Facebook", en: "Facebook page" },
          {
            ar: "الرابط المذكور في مصدر موقع أبرار",
            en: "Page listed by Abrar's website source",
          },
          "social",
          "blue"
        ),
        ...socialIcon("facebook"),
      },
    ],
  },
  quran: {
    slug: "quran",
    title: { ar: "القرآن الكريم", en: "The Noble Quran" },
    monogram: "ق",
    bio: {
      ar: "افتح خدمة القرآن مباشرةً مجانًا. يبقى النص والتفسير ونسب المصادر في الخدمة الأصلية.",
      en: "Open the Quran service directly for free. Text, tafsir and source attribution stay on the original service.",
    },
    note: {
      ar: "لا يتطلب دليل الروابط هذا إنشاء حساب في زوكا للوصول إلى القرآن.",
      en: "This link page does not require a ZOOKA account to reach the Quran.",
    },
    officialSite: quran,
    links: [
      official(
        "quran",
        quran,
        { ar: "افتح القرآن الكريم مجانًا", en: "Open the Quran for free" },
        undefined,
        "book",
        "gold"
      ),
      official(
        "zekr",
        zekr.href,
        { ar: "منصة ذِكر", en: "ZEKR platform" },
        undefined,
        "website",
        "green"
      ),
    ],
  },
  zekr: {
    slug: "zekr",
    title: { ar: "ذِكر", en: "ZEKR" },
    monogram: "ذ",
    bio: {
      ar: "منصة ذِكر وخدمات القرآن والتفسير في مواقعها الأصلية، دون اشتراط حساب زوكا.",
      en: "ZEKR and Quran/tafsir services on their original websites, without a ZOOKA account gate.",
    },
    officialSite: zekr.href,
    links: [
      official(
        "zekr",
        zekr.href,
        { ar: "افتح منصة ذِكر مجانًا", en: "Open ZEKR for free" },
        undefined,
        "website",
        "green"
      ),
      official(
        "quran",
        quran,
        { ar: "القرآن الكريم مجانًا", en: "Open the Quran for free" },
        undefined,
        "book",
        "gold"
      ),
    ],
  },
};

export function getBrandLinkProfile(
  slug: string
): BrandLinkProfileData | undefined {
  return Object.hasOwn(PROFILES, slug)
    ? PROFILES[slug as BrandSlug]
    : undefined;
}

export function profileCanonicalUrl(slug: BrandSlug): string {
  return SITE_URL + BRAND_PROFILE_PATHS[slug];
}
