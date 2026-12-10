import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/marketing/site-header";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { CONTACT_EMAIL } from "@/lib/legal-entity";

export const metadata: Metadata = {
  title: "طلب شراكة | Partnership request",
  description:
    "أرسل طلب شراكة إلى فريق زوكا لمناقشة برنامج الإحالة أو التعاون التجاري والتقني. Contact ZOOKA-AI about referrals or business and developer collaboration.",
};

export default async function PartnerJoinPage() {
  const lang = await getLang();
  const isAr = lang === "ar";
  const subject = isAr ? "طلب شراكة مع زوكا" : "ZOOKA AI partnership request";
  const body = isAr
    ? "مرحبًا، أود مناقشة شراكة مع زوكا.\r\nالاسم:\r\nالشركة أو النشاط:\r\nفكرة التعاون:"
    : "Hello, I would like to discuss a partnership with ZOOKA AI.\r\nName:\r\nCompany or business:\r\nCollaboration idea:";
  const emailUrl = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const hasWhatsApp = /[0-9]/.test(process.env.SUPPORT_WHATSAPP_PHONE ?? "");

  const topics = isAr
    ? [
        "برنامج الإحالة",
        "العمل تحت علامتك التجارية أو التعاون في منطقتك",
        "مقترح تكامل أو مهارة",
      ]
    : [
        "Referral program",
        "White-label or regional collaboration",
        "Integration or skill proposal",
      ];

  return (
    <>
      <SiteHeader lang={lang} />
      <main
        className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-16"
        dir={dirOf(lang)}
        lang={lang}
        style={{ fontFamily: fontOf(lang) }}
      >
        <header className="text-center">
          <h1 className="text-3xl font-bold sm:text-5xl">
            {isAr ? "قدّم طلب شراكة" : "Request a partnership"}
          </h1>
          <p className="text-muted-foreground mx-auto mt-4 max-w-xl">
            {isAr
              ? "عرّفنا باسمك واسم نشاطك وفكرة التعاون. يراجع الفريق طلبك ويتواصل معك لمناقشة التفاصيل."
              : "Tell us your name, business, and collaboration idea. The team will review your request and follow up to discuss the details."}
          </p>
        </header>

        <section
          aria-labelledby="topics-heading"
          className="rounded-2xl border p-5 sm:p-6"
        >
          <h2 className="text-xl font-semibold" id="topics-heading">
            {isAr ? "موضوعات يمكنك طرحها" : "Topics you can discuss"}
          </h2>
          <ul className="text-muted-foreground mt-3 list-disc space-y-2 ps-5">
            {topics.map((topic) => (
              <li key={topic}>{topic}</li>
            ))}
          </ul>

          <div className="mt-6 flex flex-wrap gap-3">
            <a
              className="bg-primary text-primary-foreground inline-flex min-h-11 items-center rounded-lg px-4 py-2 font-medium"
              href={emailUrl}
            >
              {isAr ? "أرسل طلبًا بالبريد" : "Send a request by email"}
            </a>
            {hasWhatsApp && (
              <a
                className="inline-flex min-h-11 items-center rounded-lg border px-4 py-2 font-medium"
                href={`/wa?intent=partnership&lang=${lang}`}
                rel="noreferrer"
                target="_blank"
              >
                {isAr
                  ? "أرسل الطلب على واتساب"
                  : "Send the request on WhatsApp"}
              </a>
            )}
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border px-4 py-2 font-medium"
              href="/contact"
            >
              {isAr ? "خيارات التواصل الأخرى" : "Other contact options"}
            </Link>
          </div>
        </section>

        <nav
          aria-label={isAr ? "روابط الشراكة" : "Partnership links"}
          className="text-muted-foreground flex flex-wrap justify-center gap-x-5 text-sm"
        >
          <Link
            className="inline-flex min-h-11 items-center underline"
            href="/partners"
          >
            {isAr ? "الشركاء والثقة" : "Partners and Trust"}
          </Link>
          <Link
            className="inline-flex min-h-11 items-center underline"
            href="/pricing"
          >
            {isAr ? "الأسعار" : "Pricing"}
          </Link>
          <Link
            className="inline-flex min-h-11 items-center underline"
            href="/terms"
          >
            {isAr ? "شروط الاستخدام" : "Terms of use"}
          </Link>
        </nav>
      </main>
    </>
  );
}
