import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/marketing/site-header";
import { dirOf, fontOf, getLang } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "الشركاء والثقة | Partners and Trust",
  description:
    "تعرّف على شراكات زوكا، وموارد المطورين، وطريقة الإبلاغ عن ثغرة. Explore ZOOKA-AI partnerships, developer resources, and vulnerability reporting.",
};

export default async function PartnersPage() {
  const lang = await getLang();
  const isAr = lang === "ar";

  return (
    <>
      <SiteHeader lang={lang} />
      <main
        className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-4 py-10 sm:px-6 sm:py-16"
        dir={dirOf(lang)}
        lang={lang}
        style={{ fontFamily: fontOf(lang) }}
      >
        <header className="from-primary/10 rounded-3xl border bg-gradient-to-br to-transparent p-6 sm:p-10">
          <h1 className="text-3xl font-bold sm:text-5xl">
            {isAr ? "الشركاء والثقة" : "Partners and Trust"}
          </h1>
          <nav
            aria-label={
              isAr ? "أقسام الشركاء والثقة" : "Partners and Trust sections"
            }
            className="mt-6 flex flex-wrap gap-3"
          >
            <Link
              className="bg-primary text-primary-foreground inline-flex min-h-11 items-center rounded-lg px-4 py-2 font-medium"
              href="/partners/join"
            >
              {isAr ? "قدّم طلب شراكة" : "Request a partnership"}
            </Link>
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border px-4 py-2 font-medium"
              href="/developer"
            >
              {isAr ? "تعرّف على المطوّر" : "Meet the developer"}
            </Link>
            <a
              className="inline-flex min-h-11 items-center rounded-lg border px-4 py-2 font-medium"
              href="#trust"
            >
              {isAr ? "الثقة والأمان" : "Trust and security"}
            </a>
          </nav>
        </header>

        <div className="grid gap-4 md:grid-cols-2">
          <section
            aria-labelledby="referrals-heading"
            className="rounded-2xl border p-5 sm:p-6"
          >
            <h2 className="text-xl font-semibold" id="referrals-heading">
              {isAr ? "برنامج الإحالة" : "Referral program"}
            </h2>
            <p className="text-muted-foreground mt-2 text-sm">
              {isAr
                ? "أرسل طلبك للفريق لمراجعته. عند القبول، يمكنك استخدام رابط إحالة خاص بك. استفسر من الفريق عن شروط الإحالة والدفع قبل الانضمام."
                : "Send your request for the team to review. If approved, you can use your own referral link. Ask the team about referral and payment terms before you join."}
            </p>
            <Link
              className="text-primary inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="/pricing"
            >
              {isAr ? "اطّلع على أسعار الاشتراكات" : "View subscription pricing"}
            </Link>
          </section>

          <section
            aria-labelledby="collaboration-heading"
            className="rounded-2xl border p-5 sm:p-6"
          >
            <h2 className="text-xl font-semibold" id="collaboration-heading">
              {isAr
                ? "التعاون مع المطورين والشركات"
                : "Developer and business collaboration"}
            </h2>
            <p className="text-muted-foreground mt-2 text-sm">
              {isAr
                ? "هل لديك فكرة لتكامل أو مهارة أو تعاون تجاري؟ شارك وصفًا مختصرًا مع الفريق."
                : "Have an idea for an integration, skill, or business collaboration? Share a short overview with the team."}
            </p>
            <Link
              className="text-primary inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="/contact"
            >
              {isAr ? "تواصل مع زوكا" : "Contact ZOOKA-AI"}
            </Link>
          </section>
        </div>

        <section
          aria-labelledby="trust-heading"
          className="scroll-mt-24 rounded-2xl border p-5 sm:p-6"
          id="trust"
        >
          <h2 className="text-xl font-semibold" id="trust-heading">
            {isAr ? "الثقة والأمان" : "Trust and security"}
          </h2>
          <p className="text-muted-foreground mt-2 text-sm">
            {isAr
              ? "لتبليغ خاص عن ثغرة أمنية، راسل فريق الأمان بالبريد. احتفظ بتفاصيل الثغرة خارج البلاغات العامة على GitHub."
              : "Email the security team to report a vulnerability privately. Keep vulnerability details out of public GitHub issues."}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-6 text-sm">
            <a
              className="text-primary inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="mailto:security@zooka-ai.com"
            >
              {isAr ? "أبلغ عن ثغرة" : "Report a vulnerability"}
            </a>
            <a
              className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="https://github.com/ZOOKA-AI/platform/blob/main/SECURITY.md"
            >
              {isAr ? "سياسة الأمان" : "Security policy"}
            </a>
            <a
              className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="/.well-known/security.txt"
            >
              {isAr ? "ملف التواصل الأمني" : "Security contact file"}
            </a>
            <Link
              className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="/privacy"
            >
              {isAr ? "الخصوصية" : "Privacy"}
            </Link>
            <Link
              className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              href="/terms"
            >
              {isAr ? "شروط الاستخدام" : "Terms of use"}
            </Link>
          </div>
        </section>

        <Link
          className="text-muted-foreground inline-flex min-h-11 items-center self-center text-sm underline"
          href="/"
        >
          {isAr ? "العودة إلى المحادثة" : "Back to chat"}
        </Link>
      </main>
    </>
  );
}
