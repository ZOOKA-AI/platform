type EcosystemLang = "ar" | "en";

type LocalizedText = Record<EcosystemLang, string>;

export const ecosystemDestinations = [
  {
    id: "zekr",
    href: "https://zekr.by.zooka-ai.com/",
    name: { ar: "ذِكر | القرآن الكريم", en: "ZEKR | Quran" },
    category: { ar: "خدمة قرآنية مجانية", en: "Free Quran service" },
    description: {
      ar: "افتح منصة ذِكر أو خدمة القرآن والتفسير في موقعيهما الأصليين. يبقى المحتوى والمصادر في الموقع الأصلي لكل خدمة.",
      en: "Open ZEKR or its Quran and tafsir service on their original websites. Content and source attributions remain on the original service.",
    },
    action: { ar: "افتح منصة ذِكر مجانًا", en: "Open ZEKR for free" },
    secondaryLink: {
      href: "https://quran.zekr.by.zooka-ai.com/",
      action: { ar: "افتح القرآن مجانًا", en: "Open Quran for free" },
    },
  },
  {
    id: "abrar",
    href: "https://abrarhomes.com/",
    name: { ar: "أبرار العقارية", en: "Abrar Homes" },
    category: { ar: "التسويق العقاري", en: "Real estate marketing" },
    description: {
      ar: "تصفّح موقع أبرار العقارية واستفسر مباشرةً عن العقارات وطلبات المعاينة.",
      en: "Visit Abrar Homes to explore properties and inquire about viewings directly.",
    },
    action: { ar: "افتح موقع أبرار", en: "Open Abrar Homes" },
  },
  {
    id: "royal",
    href: "https://royalharoon.com/",
    name: { ar: "رويال هارون", en: "Royal Haroon" },
    category: { ar: "خدمات التنظيف", en: "Cleaning services" },
    description: {
      ar: "استكشف خدمات التنظيف وتواصل مع رويال هارون من موقع الشركة.",
      en: "Explore cleaning services and contact Royal Haroon through its company website.",
    },
    action: { ar: "افتح موقع رويال", en: "Open Royal Haroon" },
  },
] as const satisfies readonly {
  id: string;
  href: string;
  name: LocalizedText;
  category: LocalizedText;
  description: LocalizedText;
  action: LocalizedText;
  secondaryLink?: { href: string; action: LocalizedText };
}[];

export type EcosystemId = (typeof ecosystemDestinations)[number]["id"];

export const ecosystemCopy = {
  ar: {
    title: "منظومة زوكا",
    subtitle: "تطبيقات وخدمات مستقلة، في مكان واحد للتعرّف عليها والوصول إليها.",
    accountTitle: "إدارة التكاملات من حساب زوكا",
    accountBody:
      "سجّل الدخول إلى زوكا، ثم افتح إعدادات التكاملات لمعرفة خيارات الربط المتاحة لحسابك وصلاحياتها. قد تتطلب التطبيقات حسابًا مستقلًا أو تفويضًا منفصلًا؛ لا يُنشئ دخول زوكا جلسة دخول مشتركة معها.",
    freeNote:
      "ذِكر والقرآن متاحان مجانًا مباشرةً، ولا يتطلب فتح موقعيهما حسابًا في زوكا.",
    login: "تسجيل الدخول إلى زوكا",
    register: "إنشاء حساب زوكا",
  },
  en: {
    title: "The ZOOKA ecosystem",
    subtitle:
      "Discover and open these independent apps and services in one place.",
    accountTitle: "Manage integrations in your ZOOKA account",
    accountBody:
      "Sign in to ZOOKA, then open integration settings to see the connections and permissions available to your account. These apps may require a separate account or authorization; signing in to ZOOKA does not sign you in to them.",
    freeNote:
      "ZEKR and its Quran service can be opened directly for free, without a ZOOKA account.",
    login: "Sign in to ZOOKA",
    register: "Create a ZOOKA account",
  },
} as const;

export const ecosystemAccountLinks = {
  login: "/login",
  register: "/register",
} as const;

export function ecosystemDirection(lang: EcosystemLang): "rtl" | "ltr" {
  return lang === "ar" ? "rtl" : "ltr";
}
