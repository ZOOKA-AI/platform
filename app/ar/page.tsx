import type { Metadata } from "next";
import Link from "next/link";

import { workspaceCapabilities } from "@/lib/marketing/workspace-capabilities";
import { SITE_URL } from "@/lib/site";

const PAGE_URL = `${SITE_URL}/ar`;

export const metadata: Metadata = {
  title: "منصة ذكاء اصطناعي متكاملة",
  description:
    "منصة ذكاء اصطناعي متكاملة: وكلاء أذكياء، أتمتة، استوديوهات إبداعية، وتكاملات — في مساحة عمل واحدة. تقنية بإيمان، تقدّم بأخلاق.",
  alternates: {
    canonical: PAGE_URL,
    languages: {
      ar: PAGE_URL,
      en: SITE_URL,
      "x-default": SITE_URL,
    },
  },
  openGraph: {
    type: "website",
    url: PAGE_URL,
    siteName: "ZOOKA-AI",
    title: "ZOOKA-AI — منصة ذكاء اصطناعي متكاملة",
    description:
      "منصة ذكاء اصطناعي متكاملة: وكلاء أذكياء، أتمتة، استوديوهات إبداعية، وتكاملات في مساحة عمل واحدة.",
    locale: "ar_AE",
  },
};

const TASKS = [
  "اكتب رد واتساب احترافي لعميل يسأل عن أسعار خدمة التنظيف",
  "جهّز عرض سعر لشركة مقاولات بصيغة جدول",
  "اقترح خطة تسويق شهرية لمطعم في دبي",
  "صغ بريدًا لمتابعة فاتورة متأخرة بلطف",
];

const PLANS = [
  {
    name: "مجاني",
    price: "$0",
    period: "للأبد",
    forWho: "للتجربة",
    features: [
      "1,000 رسالة شهريًا",
      "النماذج الأساسية",
      "مساحة عمل واحدة",
      "ربط حساباتك في الخدمات المتاحة وقراءة بياناتها في المحادثة",
      "المحادثة للقراءة فقط؛ التنفيذ بوضع الوكيل المدفوع",
    ],
    cta: "ابدأ مجانًا",
    ctaHref: "/register",
    highlight: false,
  },
  {
    name: "احترافي",
    price: "$19",
    period: "شهريًا",
    forWho: "للفرد والمستقل",
    features: [
      "10,000 رسالة شهريًا",
      "النماذج المتقدمة",
      "تنفيذ الإجراءات المتاحة على الموصلات بوضع الوكيل",
      "وضع الوكيل والبحث في الويب",
    ],
    cta: "اختر الاحترافي",
    ctaHref: "/pricing",
    highlight: true,
  },
  {
    name: "الأعمال",
    price: "$49",
    period: "شهريًا",
    forWho: "للشركات والمكاتب",
    features: [
      "100,000 رسالة شهريًا",
      "مساحات عمل للفريق وأعضاء متعددون",
      "سجل تدقيق للتكاملات",
      "دعم بأولوية",
    ],
    cta: "اختر الأعمال",
    ctaHref: "/pricing",
    highlight: false,
  },
  {
    name: "مؤسسات",
    price: "على الطلب",
    period: "سنوي",
    forWho: "للمجموعات والفروع",
    features: [
      "حدود مخصصة لكل قسم",
      "عزل بيانات صارم لكل فرع",
      "تكاملات مبنية حسب طلبك",
      "مدير نجاح مخصص",
    ],
    cta: "تحدث معنا",
    ctaHref: "/contact",
    highlight: false,
  },
];

const FAQS = [
  {
    q: "هل يحتاج الوكيل أن أعطيه كلمة مرور حسابي؟",
    a: "لا ترسل كلمة مرورك في المحادثة. اربط حسابك بموافقة المزوّد الرسمية، أو أدخل مفتاحك في صفحة الإعداد عندما يدعمه المزوّد. تُحفظ بيانات الربط مشفّرة لحسابك داخل مساحة العمل، ويمكنك فصلها من صفحة الموصلات.",
  },
  {
    q: "هل بياناتي مشتركة بين المساحات؟",
    a: "لا. كل مساحة عمل معزولة ببياناتها، وكل مستخدم يربط حساباته بنفسه. لا يتيح ربطك حسابات زوكا أو حسابات أعضاء المساحة الآخرين.",
  },
  {
    q: "ما الفرق بين الوضع العادي ووضع الوكيل؟",
    a: "الربط وقراءة بيانات حساباتك متاحان مجانًا بعد التسجيل. المحادثة للقراءة فقط على الموصلات في كل الخطط؛ تنفيذ الأوامر عليها يحتاج وضع الوكيل بخطة مدفوعة وصلاحياتك والموافقات المطلوبة.",
  },
  {
    q: "هل يمكنني الإلغاء أو تغيير الباقة؟",
    a: "نعم، التغيير والإلغاء من إعدادات الحساب، ويسري التغيير من دورة الفوترة التالية.",
  },
];

export default function ArabicLandingPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "ZOOKA-AI",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: PAGE_URL,
        inLanguage: "ar",
        description:
          "مساحة عمل للذكاء الاصطناعي بالعربية والإنجليزية تجمع المحادثات والوكلاء والاستوديو والتكاملات.",
        offers: {
          "@type": "AggregateOffer",
          priceCurrency: "USD",
          lowPrice: "0",
          highPrice: "49",
          offerCount: 3,
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQS.map((item) => ({
          "@type": "Question",
          name: item.q,
          acceptedAnswer: { "@type": "Answer", text: item.a },
        })),
      },
    ],
  };

  return (
    <div
      className="min-h-screen bg-white text-slate-900"
      dir="rtl"
      lang="ar"
      style={{ fontFamily: "var(--font-cairo), system-ui, sans-serif" }}
    >
      <script
        // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD is static and serialized here
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        type="application/ld+json"
      />

      <main className="mx-auto max-w-5xl px-5 py-16">
        <section className="text-center">
          <p className="mb-4 inline-block rounded-full bg-blue-50 px-4 py-1 text-sm text-blue-700">
            مساحة عمل زوكا للذكاء الاصطناعي
          </p>
          <h1 className="mx-auto max-w-3xl text-4xl leading-tight font-bold text-balance md:text-5xl">
            اكتب ردودك وجهّز مستنداتك من مساحة عمل واحدة
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-slate-600">
            استخدم زوكا بالعربية أو الإنجليزية لصياغة رد أو تلخيص مستند أو تجهيز
            محتوى في الاستوديو. راجع إعدادات مساحة العمل لمعرفة الأدوات المتاحة
            لحسابك.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link
              className="rounded-xl bg-blue-600 px-6 py-3 font-semibold text-white transition hover:bg-blue-700"
              href="/register"
            >
              ابدأ مجانًا
            </Link>
            <Link
              className="rounded-xl border border-slate-300 px-6 py-3 font-semibold transition hover:border-slate-400"
              href="/pricing"
            >
              عرض الخطط
            </Link>
            <Link
              className="rounded-xl px-6 py-3 font-semibold text-slate-600 transition hover:text-slate-900"
              href="/login"
            >
              تسجيل الدخول
            </Link>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="mb-5 text-center text-2xl font-semibold">
            جرّب واحدة من هذه المهام
          </h2>
          <ul className="grid gap-3 md:grid-cols-2">
            {TASKS.map((task) => (
              <li
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-700"
                key={task}
              >
                {task}
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-16">
          <h2 className="mb-6 text-center text-2xl font-semibold">
            ماذا يستطيع Zooka أن يفعل؟
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            {workspaceCapabilities.map((item) => (
              <div
                className="rounded-2xl border border-slate-200 p-5"
                key={item.title.en}
              >
                <h3 className="mb-2 font-semibold">{item.title.ar}</h3>
                <p className="text-sm leading-relaxed text-slate-600">
                  {item.body.ar}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16">
          <h2 className="mb-2 text-center text-2xl font-semibold">
            خطط واضحة تناسب حجم عملك
          </h2>
          <p className="mb-6 text-center text-sm text-slate-500">
            الأسعار بالدولار الأمريكي
          </p>
          <div className="grid gap-4 md:grid-cols-4">
            {PLANS.map((plan) => (
              <div
                className={`flex flex-col rounded-2xl border p-5 ${
                  plan.highlight
                    ? "border-blue-600 shadow-sm ring-1 ring-blue-600"
                    : "border-slate-200"
                }`}
                key={plan.name}
              >
                <p className="text-xs text-slate-500">{plan.forWho}</p>
                <h3 className="mt-1 text-xl font-bold">{plan.name}</h3>
                <p className="mt-2">
                  <span className="text-3xl font-bold">{plan.price}</span>{" "}
                  <span className="text-sm text-slate-500">{plan.period}</span>
                </p>
                <ul className="mt-4 flex-1 space-y-2 text-sm text-slate-700">
                  {plan.features.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
                <Link
                  className={`mt-5 rounded-xl px-4 py-2 text-center font-semibold transition ${
                    plan.highlight
                      ? "bg-blue-600 text-white hover:bg-blue-700"
                      : "border border-slate-300 hover:border-slate-400"
                  }`}
                  href={plan.ctaHref}
                >
                  {plan.cta}
                </Link>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16">
          <h2 className="mb-6 text-center text-2xl font-semibold">
            أسئلة شائعة
          </h2>
          <div className="space-y-3">
            {FAQS.map((item) => (
              <details
                className="rounded-xl border border-slate-200 p-4"
                key={item.q}
              >
                <summary className="cursor-pointer font-semibold">
                  {item.q}
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {item.a}
                </p>
              </details>
            ))}
          </div>
        </section>

        <section className="mt-16 rounded-2xl bg-slate-900 p-8 text-center text-white">
          <h2 className="text-2xl font-semibold">
            جاهز تجرّب Zooka على شغلك الحقيقي؟
          </h2>
          <p className="mt-2 text-slate-300">
            ابدأ بالباقة المجانية، واربط أدواتك عندما تكون جاهزًا.
          </p>
          <Link
            className="mt-6 inline-block rounded-xl bg-white px-6 py-3 font-semibold text-slate-900"
            href="/register"
          >
            ابدأ مجانًا
          </Link>
        </section>

        <footer className="mt-12 text-center text-sm text-slate-500">
          <p>
            <a
              className="hover:text-slate-700"
              href="/en"
              hrefLang="en"
              lang="en"
            >
              English
            </a>
            {" · "}
            <Link className="hover:text-slate-700" href="/contact">
              تواصل معنا
            </Link>
            {" · "}
            <Link className="hover:text-slate-700" href="/privacy">
              الخصوصية
            </Link>
            {" · "}
            <Link className="hover:text-slate-700" href="/terms">
              الشروط
            </Link>
          </p>
          <p className="mt-3">© 2026 ZOOKA-AI</p>
        </footer>
      </main>
    </div>
  );
}
