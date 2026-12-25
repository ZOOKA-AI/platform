import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "شروط الاستخدام",
  description: "شروط استخدام منصة ZOOKA-AI: الاشتراكات والاستخدام العادل.",
  alternates: { canonical: "./" },
};

import Link from "next/link";
import { SiteHeader } from "@/components/marketing/site-header";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import {
  CONTACT_EMAIL,
  LEGAL_ADDRESS,
  LEGAL_ENTITY_NAME,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_E164,
} from "@/lib/legal-entity";

async function TermsContent() {
  const lang = await getLang();
  const ar = lang === "ar";

  return (
    <>
      <SiteHeader lang={lang} />
      <main
        className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-8 p-6 py-16"
        dir={dirOf(lang)}
        lang={lang}
        style={{ fontFamily: fontOf(lang) }}
      >
        <div className="absolute end-4 top-4 z-10" />
        <header className="flex flex-col gap-2">
          <p className="text-muted-foreground text-sm">
            {ar ? "قانوني" : "Legal"}
          </p>
          <h1 className="text-3xl font-semibold">
            {ar ? "شروط الخدمة" : "Terms of Service"}
          </h1>
          <p className="text-muted-foreground text-sm">
            {ar
              ? "آخر تحديث: 23 أكتوبر 2026"
              : "Last updated: October 23, 2026"}
          </p>
        </header>

        <section className="border-border bg-muted/40 flex flex-col gap-1 rounded-lg border p-4 text-sm leading-relaxed">
          <p className="font-semibold">
            {ar ? "الجهة المشغّلة للخدمة" : "Who operates this service"}
          </p>
          <p>{ar ? LEGAL_ENTITY_NAME.ar : LEGAL_ENTITY_NAME.en}</p>
          <p className="text-muted-foreground">
            {ar ? LEGAL_ADDRESS.ar : LEGAL_ADDRESS.en}
          </p>
          <p className="text-muted-foreground">
            {ar ? "للتواصل: " : "Contact: "}
            <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
          </p>
          {SUPPORT_PHONE_E164 && SUPPORT_PHONE_DISPLAY ? (
            <p className="text-muted-foreground">
              {ar ? "الهاتف: " : "Phone: "}
              <a
                className="underline"
                dir="ltr"
                href={`tel:${SUPPORT_PHONE_E164}`}
              >
                {SUPPORT_PHONE_DISPLAY}
              </a>
            </p>
          ) : null}
        </section>

        <section className="flex flex-col gap-4 text-sm leading-relaxed">
          {ar ? (
            <>
              <p>
                تحكم هذه الشروط استخدامك لخدمة المحادثة الذكية زوكا إيه آي على
                موقع zooka-ai.com. بإنشاء حساب أو استخدام الخدمة فأنت تقبل هذه
                الشروط.
              </p>

              <h2 className="text-lg font-semibold">الخدمة</h2>
              <p>
                تقدم زوكا إيه آي محادثات ذكية بالذكاء الاصطناعي. حدود الرسائل
                تعتمد على باقتك: المجانية (1,000 رسالة شهرياً)، الاحترافية (19$
                شهرياً، 10,000 رسالة)، والأعمال (49$ شهرياً، 100,000 رسالة).
              </p>

              <h2 className="text-lg font-semibold">حسابك</h2>
              <p>
                أنت مسؤول عن الحفاظ على بيانات دخولك وعن أي نشاط يتم عبر حسابك،
                ويجب أن تقدم معلومات صحيحة عند التسجيل.
              </p>

              <h2 className="text-lg font-semibold">الاستخدام المقبول</h2>
              <p>
                لا يجوز استخدام الخدمة لأغراض غير قانونية، أو لتوليد محتوى ضار
                أو مسيء، أو لمحاولة تجاوز حدود الباقة، أو لتعطيل الخدمة. يحق لنا
                إيقاف الحسابات المخالفة لهذه القواعد.
              </p>

              <h2 className="text-lg font-semibold">الاشتراكات والفوترة</h2>
              <p>
                تتجدد الباقات المدفوعة شهرياً حتى الإلغاء. تُعالَج المدفوعات عبر
                Stripe. يمكنك الإلغاء في أي وقت، ويستمر وصولك للميزات المدفوعة
                حتى نهاية الفترة المدفوعة.
              </p>

              <h2 className="text-lg font-semibold">
                تنبيه بشأن مخرجات الذكاء الاصطناعي
              </h2>
              <p>
                قد تكون ردود الذكاء الاصطناعي غير دقيقة أو ناقصة. لا تعتمد عليها
                في قرارات مهنية أو طبية أو قانونية أو مالية.
              </p>

              <h2 className="text-lg font-semibold">حدود المسؤولية</h2>
              <p>
                تقدم الخدمة &quot;كما هي&quot; دون ضمانات. وبالقدر الأقصى
                المسموح به قانوناً، لا تتحمل زوكا إيه آي مسؤولية أي أضرار غير
                مباشرة أو تبعية ناتجة عن استخدام الخدمة.
              </p>

              <h2 className="text-lg font-semibold">التغييرات</h2>
              <p>
                قد نحدّث هذه الشروط، وتُعكس التغييرات الجوهرية في التاريخ أعلاه.
                استمرارك في الاستخدام بعد أي تغيير يعني قبولك له.
              </p>

              <h2 className="text-lg font-semibold">التواصل</h2>
              <p>
                أسئلة حول هذه الشروط:{" "}
                <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>
                  {CONTACT_EMAIL}
                </a>
              </p>
            </>
          ) : (
            <>
              <p>
                These Terms govern your use of the ZOOKA-AI chatbot service at
                zooka-ai.com. By creating an account or using the service, you
                accept these terms.
              </p>

              <h2 className="text-lg font-semibold">The service</h2>
              <p>
                ZOOKA-AI provides AI-powered chatbot conversations. Message
                limits depend on your plan: Free (1,000 messages per month), Pro
                ($19 per month, 10,000 messages), and Business ($49 per month,
                100,000 messages).
              </p>

              <h2 className="text-lg font-semibold">Your account</h2>
              <p>
                You are responsible for keeping your credentials safe and for
                activity under your account. You must provide accurate
                information when registering.
              </p>

              <h2 className="text-lg font-semibold">Acceptable use</h2>
              <p>
                You may not use the service for illegal purposes, to generate
                harmful or abusive content, to attempt to bypass plan limits, or
                to disrupt the service. We may suspend accounts that violate
                these rules.
              </p>

              <h2 className="text-lg font-semibold">
                Subscriptions and billing
              </h2>
              <p>
                Paid plans renew monthly until cancelled. Payments are processed
                by Stripe. You can cancel at any time; access to paid features
                continues until the end of the paid period.
              </p>

              <h2 className="text-lg font-semibold">AI output disclaimer</h2>
              <p>
                AI responses may be inaccurate or incomplete. Do not rely on
                them for professional, medical, legal, or financial decisions.
              </p>

              <h2 className="text-lg font-semibold">Limitation of liability</h2>
              <p>
                The service is provided &quot;as is&quot; without warranties. To
                the maximum extent permitted by law, ZOOKA-AI is not liable for
                indirect or consequential damages arising from use of the
                service.
              </p>

              <h2 className="text-lg font-semibold">Changes</h2>
              <p>
                We may update these terms; material changes will be reflected in
                the date above. Continued use after changes means you accept
                them.
              </p>

              <h2 className="text-lg font-semibold">Contact</h2>
              <p>
                Questions about these terms:{" "}
                <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>
                  {CONTACT_EMAIL}
                </a>
              </p>
            </>
          )}
        </section>

        <footer className="text-muted-foreground flex gap-4 text-sm">
          <Link className="hover:underline" href="/privacy">
            {ar ? "سياسة الخصوصية" : "Privacy Policy"}
          </Link>
          <Link className="hover:underline" href="/pricing">
            {ar ? "الباقات والأسعار" : "Pricing"}
          </Link>
        </footer>
      </main>
    </>
  );
}

export default function TermsPage() {
  return (
    <Suspense fallback={null}>
      <TermsContent />
    </Suspense>
  );
}
