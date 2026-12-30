import type { Lang } from "@/lib/i18n";

type Localized = Record<Lang, string>;
type ContentKind = "public" | "local-preview" | "sign-in";

export interface PublicContentLink {
  href: `/${string}`;
  title: Localized;
  detail: Localized;
  kind: ContentKind;
  poster?: "/images/zooka-demo-poster.png";
}

export interface PublicContentGroup {
  id: "discover" | "learn" | "support" | "workspace";
  title: Localized;
  links: readonly PublicContentLink[];
}

/** Existing public routes only. Do not infer publication or runtime readiness from a route. */
const GROUPS: readonly PublicContentGroup[] = [
  {
    id: "discover",
    title: { ar: "اكتشف زوكا", en: "Discover Zooka" },
    links: [
      {
        href: "/explore",
        title: { ar: "دليل المنصة", en: "Platform overview" },
        detail: {
          ar: "تعرّف على المساحات والأدوات وحدودها.",
          en: "Explore spaces, tools and their boundaries.",
        },
        kind: "public",
      },
      {
        href: "/studio/templates",
        title: { ar: "قوالب المواقع", en: "Site templates" },
        detail: {
          ar: "أمثلة قابلة للمعاينة والتعديل محليًا، وليست مواقع منشورة.",
          en: "Browser-local examples to preview and edit, not published sites.",
        },
        kind: "local-preview",
      },
      {
        href: "/pricing",
        title: { ar: "الخطط والأسعار", en: "Plans and pricing" },
        detail: {
          ar: "راجع الخطط وشروط الاستخدام قبل اختيار اشتراك.",
          en: "Review plans and usage terms before choosing a subscription.",
        },
        kind: "public",
      },
    ],
  },
  {
    id: "learn",
    title: { ar: "تعلّم وشاهد", en: "Learn and watch" },
    links: [
      {
        href: "/blog",
        title: { ar: "المدونة", en: "Blog" },
        detail: {
          ar: "تصفّح المقالات المنشورة عند توفرها.",
          en: "Browse published articles when available.",
        },
        kind: "public",
      },
      {
        href: "/videos/zooka-demo",
        title: { ar: "جولة زوكا المصوّرة", en: "Zooka demo tour" },
        detail: {
          ar: "جولة تعريفية صامتة مدتها 28 ثانية.",
          en: "A silent 28-second introductory tour.",
        },
        kind: "public",
        poster: "/images/zooka-demo-poster.png",
      },
      {
        href: "/tv",
        title: { ar: "زوكا TV", en: "Zooka TV" },
        detail: {
          ar: "دليل الفيديوهات والفئات؛ تظهر المواد المتاحة في صفحتها.",
          en: "Video catalog and categories; availability is shown on that page.",
        },
        kind: "public",
      },
    ],
  },
  {
    id: "support",
    title: { ar: "المعلومات والدعم", en: "Information and support" },
    links: [
      {
        href: "/about",
        title: { ar: "من نحن", en: "About us" },
        detail: { ar: "تعرّف على زوكا.", en: "Learn about Zooka." },
        kind: "public",
      },
      {
        href: "/platform-readiness",
        title: { ar: "دليل الجاهزية", en: "Readiness guide" },
        detail: {
          ar: "دليل توضيحي للقدرات وليس مراقبة لحظية.",
          en: "A capability guide, not live monitoring.",
        },
        kind: "public",
      },
      {
        href: "/status",
        title: { ar: "حالة الوصول للموقع", en: "Web access status" },
        detail: {
          ar: "فحص وصول متصفحك للموقع، وليس حالة جميع الأنظمة.",
          en: "Check browser reachability, not the health of every system.",
        },
        kind: "public",
      },
      {
        href: "/support",
        title: { ar: "المساعدة", en: "Help center" },
        detail: {
          ar: "أدلة الدعم والأسئلة الشائعة.",
          en: "Support guides and frequently asked questions.",
        },
        kind: "public",
      },
    ],
  },
  {
    id: "workspace",
    title: { ar: "مساحة العمل", en: "Workspace" },
    links: [
      {
        href: "/login",
        title: { ar: "تسجيل الدخول", en: "Sign in" },
        detail: {
          ar: "المحادثات الخاصة والمشاريع والتكاملات تحتاج حسابًا مصادقًا عليه.",
          en: "Private chats, projects and integrations require an authenticated account.",
        },
        kind: "sign-in",
      },
    ],
  },
];

const ECOSYSTEM_LINK: PublicContentLink = {
  href: "/explore#ecosystem",
  title: { ar: "التطبيقات العامة المرتبطة", en: "Related public apps" },
  detail: {
    ar: "تصفّح روابط التطبيقات العامة من دليل المنصة.",
    en: "Browse related public application links in the platform guide.",
  },
  kind: "public",
};

/** Enable ecosystemLinkReady only once the shared public ecosystem section is accepted. */
export function getPublicContentGroups(
  currentPath?: string,
  ecosystemLinkReady = false
): PublicContentGroup[] {
  return GROUPS.map((group) => ({
    ...group,
    links: (group.id === "discover" && ecosystemLinkReady
      ? [...group.links, ECOSYSTEM_LINK]
      : group.links
    ).filter((link) => link.href !== currentPath),
  })).filter((group) => group.links.length > 0);
}

/** Exact developer references supplied by the owner; not claims of certification or sign-in. */
export const publicDeveloperReferences = [
  {
    href: "https://g.dev/zooka-ai",
    title: { ar: "مرجع المطوّر على g.dev", en: "g.dev developer reference" },
    detail: {
      ar: "مرجع خارجي حدده المالك.",
      en: "External reference supplied by the owner.",
    },
  },
  {
    href: "https://github.com/ZOOKA-AI",
    title: { ar: "مؤسسة زوكا على GitHub", en: "ZOOKA-AI GitHub organization" },
    detail: {
      ar: "صفحة المؤسسة الخارجية على GitHub.",
      en: "External organization page on GitHub.",
    },
  },
] as const;
