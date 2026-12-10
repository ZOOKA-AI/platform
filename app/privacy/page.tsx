import { Suspense } from "react";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `سياسة الخصوصية`,
  description: `سياسة الخصوصية في ZOOKA-AI: كيف نجمع بياناتك ونحميها.`,
  alternates: { canonical: "./" },
};
import Link from "next/link";
import { SiteHeader } from "@/components/marketing/site-header";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { LEGAL_ADDRESS, LEGAL_ENTITY_NAME, CONTACT_EMAIL } from "@/lib/legal-entity";

async function PrivacyContent() {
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
      <div className="absolute top-4 end-4 z-10">
      </div>
      <header className="flex flex-col gap-2">
        <p className="text-muted-foreground text-sm">
          {ar ? "قانوني" : "Legal"}
        </p>
        <h1 className="font-semibold text-3xl">
          {ar ? "سياسة الخصوصية" : "Privacy Policy"}
        </h1>
        <p className="text-muted-foreground text-sm">
          {ar ? "آخر تحديث: 8 ديسمبر 2026" : "Last updated: December 8, 2026"}
        </p>
      </header>

      <section className="border-border bg-muted/40 flex flex-col gap-1 rounded-lg border p-4 text-sm leading-relaxed">
        <p className="font-semibold">{ar ? "الجهة المشغّلة للخدمة" : "Who operates this service"}</p>
        <p>{ar ? LEGAL_ENTITY_NAME.ar : LEGAL_ENTITY_NAME.en}</p>
        <p className="text-muted-foreground">{ar ? LEGAL_ADDRESS.ar : LEGAL_ADDRESS.en}</p>
        <p className="text-muted-foreground">
          {ar ? "للتواصل: " : "Contact: "}
          <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        </p>
      </section>

      <section className="flex flex-col gap-4 text-sm leading-relaxed">
        {ar ? (
          <>
            <p>
              توضح سياسة الخصوصية هذه كيف تجمع زوكا إيه آي (&quot;نحن&quot;)
              معلوماتك وتستخدمها وتحميها عند استخدامك خدمة المحادثة الذكية على
              موقع zooka-ai.com. بإنشاء حساب أو استخدام الخدمة فأنت توافق على
              الممارسات الموضحة هنا.
            </p>

            <h2 className="font-semibold text-lg">المعلومات التي نجمعها</h2>
            <ul className="flex list-disc flex-col gap-2 ps-5">
              <li>
                بيانات الحساب: بريدك الإلكتروني، وقيمة تجزئة كلمة المرور
                باستخدام bcrypt.
              </li>
              <li>
                محتوى المحادثات: الرسائل التي ترسلها والردود المولَّدة، وتُحفظ
                لتتمكن من العودة لمحادثاتك.
              </li>
              <li>
                بيانات الاستخدام: عدّاد الرسائل المستخدم لفرض حدود باقتك
                ولتحسين الخدمة.
              </li>
            </ul>

            <h2 className="font-semibold text-lg">كيف نستخدم معلوماتك</h2>
            <p>
              نستخدم معلوماتك لتشغيل الخدمة والحفاظ على سجل محادثاتك وفرض حدود
              الرسائل حسب الباقة ومعالجة مدفوعات الاشتراك ومنع إساءة الاستخدام.
            </p>

            <h2 className="font-semibold text-lg">مزوّدو نماذج الذكاء الاصطناعي</h2>
            <p>
              لتوليد الردود تُعالَج رسائلك لدى مزوّدي نماذج ذكاء اصطناعي من
              جهات خارجية. لا تشارك معلومات شخصية أو مالية أو سرية حساسة في
              المحادثات.
            </p>

            <h2 className="font-semibold text-lg">بيانات حساب Google المرتبط</h2>
            <p>
              يطلب ربط عدة خدمات للقراءة فقط صلاحيتَي قراءة Gmail ‏(gmail.readonly)
              وGoogle Drive ‏(drive.readonly). يتيح ذلك للمحادثة أو الوكيل البحث في
              حساب Google الخاص بك وقراءة رسائله وعنوان بريده وعدد الرسائل وسلاسلها، وعرض بيانات ملفات Drive وقراءة نص
              مستندات Google والملفات النصية. يرتبط التفويض بالمستخدم الذي ربط الحساب داخل مساحة العمل الحالية، ولا يمنح أعضاء آخرين استخدام حسابه. الربط والقراءة في المحادثة متاحان بالخطة المجانية.
            </p>
            <p>
              يطلب الربط الكامل لعدة خدمات أيضًا صلاحيتَي إرسال البريد (gmail.send)
              والوصول إلى أحداث Google Calendar ‏(calendar.events). تسمح صلاحية Google هذه
              بعرض الأحداث وإنشائها وتعديلها وحذفها في تقاويمك.
              تتيح أدوات التقويم الحالية في زوكا عرض أحداث تقويمك الأساسي وإنشاء أحداث فيه.
              إذا منحتَ التفويض، تستطيع المحادثة أو الوكيل عرض عناوين الأحداث
              وأوقاتها وحالتها وروابطها وعناوين بريد المشاركين. تبقى المحادثة للقراءة فقط. في وضع الوكيل على خطة مدفوعة، وبعد موافقتك
              في محادثتك على كل إجراء ومع الصلاحيات اللازمة، يستطيع الوكيل إرسال رسالة نصية عبر Gmail أو
              إنشاء حدث في التقويم. ويتولى Google إرسال الدعوات إلى الضيوف
              المدرجين في الحدث.
            </p>
            <p>
              عند اختيار خدمة واحدة، يطلب زوكا صلاحيات الخدمة المحددة فقط:
              قراءة Drive، أو قراءة Gmail مع خيار مستقل لإرسال البريد،
              أو صلاحية أحداث Google Calendar. تعرض شاشة الربط الصلاحيات
              المطلوبة قبل الانتقال إلى Google. تستبدل الموافقة الجديدة
              الصلاحيات المحفوظة لاتصال Google الشخصي في مساحة العمل الحالية؛
              لا تجمع الصلاحيات تلقائيًا. يمكنك اختيار ربط عدة خدمات إذا أردت
              تفويضها معًا.
            </p>
            <p>
              ربط Google Analytics وSearch Console من لوحة النمو تفويض
              مستقل لمالك مساحة العمل المخوّل بدخول لوحة الإدارة. يطلب صلاحيتَي قراءة تقارير حركة الموقع
              (analytics.readonly) ونتائج البحث (webmasters.readonly) لعرض
              بيانات الأداء في اللوحة.
            </p>
            <ul className="flex list-disc flex-col gap-2 ps-5">
              <li>
                تُخزَّن رموز OAuth (access وrefresh token) لربط Gmail وDrive والتقويم مشفّرة بمفتاح خاص
                بالخادم، ومرتبطة بحساب المستخدم الذي ربطها ومساحة العمل الحالية.
              </li>
              <li>
                يمكنك فصل ربط حسابك الشخصي لـGmail وDrive
                والتقويم من صفحة التكاملات. عند تأكيد اكتمال الفصل يمسح زوكا بيانات التفويض المحفوظة لهذا الربط
                ويحاول إبطال التفويض لدى Google. يمكنك مراجعة
                التفويضات وإلغاؤها من{" "}
                <a className="underline" href="https://myaccount.google.com/connections">
                  صفحة عمليات الربط في حساب Google
                </a>
                .
              </li>
              <li>
                لا نبيع بيانات Google الخاصة بك، ولا نستخدمها للإعلانات، ولا
                لتدريب نماذج ذكاء اصطناعي عامة.
              </li>
              <li>
                يمكن إرسال نتائج أدوات Gmail وDrive والتقويم التي يستخدمها
                المحادثة أو الوكيل إلى مزوّد النموذج لتوليد الرد، ويمكن أن تبقى هذه
                النتائج في سجل المحادثة بعد فصل الاتصال.
              </li>
              <li>
                عند استخدام البيانات الواردة من واجهات Google أو نقلها، تلتزم زوكا
                بما تسمح به{" "}
                <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">
                  سياسة بيانات المستخدم لخدمات Google API
                </a>
                ، بما فيها متطلبات الاستخدام المحدود.
              </li>
            </ul>

            <h2 className="font-semibold text-lg">المدفوعات</h2>
            <p>
              تُعالَج الباقات المدفوعة عبر Stripe. نحن لا نرى تفاصيل بطاقتك ولا
              نخزنها؛ يتولى Stripe جميع بيانات الدفع.
            </p>

            <h2 className="font-semibold text-lg">الاحتفاظ بالبيانات</h2>
            <p>
              تُحفظ محادثاتك وبيانات حسابك ما دام حسابك نشطاً. يمكنك طلب حذف
              حسابك وبياناتك المرتبطة في أي وقت بالتواصل معنا.
            </p>

            <h2 className="font-semibold text-lg">حقوقك</h2>
            <p>
              يمكنك طلب الوصول إلى بياناتك أو تصحيحها أو حذفها بالتواصل معنا
              عبر البريد أدناه.
            </p>

            <h2 className="font-semibold text-lg">التواصل</h2>
            <p>أسئلة حول هذه السياسة: <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></p>
          </>
        ) : (
          <>
            <p>
              This Privacy Policy explains how ZOOKA-AI (&quot;we&quot;,
              &quot;us&quot;) collects, uses, and protects your information when
              you use our chatbot service at zooka-ai.com. By creating an account
              or using the service, you agree to the practices described here.
            </p>

            <h2 className="font-semibold text-lg">Information we collect</h2>
            <ul className="flex list-disc flex-col gap-2 pl-5">
              <li>
                Account information: your email address and password (stored
                only as a secure hash).
              </li>
              <li>
                Chat content: the messages you send and the responses
                generated, saved so you can revisit your conversations.
              </li>
              <li>
                Usage information: message counts used to enforce your plan
                limits and improve the service.
              </li>
            </ul>

            <h2 className="font-semibold text-lg">How we use your information</h2>
            <p>
              We use your information to operate the service, maintain your
              chat history, enforce plan message limits, process subscription
              payments, and prevent abuse.
            </p>

            <h2 className="font-semibold text-lg">AI model providers</h2>
            <p>
              To generate responses, your messages are processed by third-party
              AI model providers. Do not share sensitive personal, financial,
              or confidential information in chats.
            </p>

            <h2 className="font-semibold text-lg">Data from your connected Google account</h2>
            <p>
              The combined read-only connection requests Gmail read access
              (gmail.readonly) and Google Drive read access (drive.readonly).
              Chat or Agent can use your own connection to read the
              account email address, mailbox message and thread counts, search and read messages, list
              Drive file details, and read Google Docs and text files to carry
              out your requests. Authorization belongs to the user who connected the account in the current workspace; it does not grant other members use of that account. Connecting and reading in Chat are available on Free.
            </p>
            <p>
              The combined full connection also requests permission to send Gmail
              messages (gmail.send) and access Google Calendar events
              (calendar.events). This Google permission covers viewing, creating, editing, and deleting events across your calendars.
              ZOOKA’s current Calendar tools list events on your primary calendar and create events there.
              If authorized, Chat or Agent can list event
              titles, times, statuses, links, and guest email addresses on
              the connected primary calendar. Chat remains read-only. In Agent mode on a paid plan, after your approval for each action in your own chat and with the required permissions, the
              Agent can send a plain-text Gmail message or create a calendar
              event. Google sends invitations to any guests added to the
              event.
            </p>
            <p>
              When you select one service, ZOOKA requests only that service’s
              permissions: Drive read access, Gmail read access with a separate
              option to send mail, or Google Calendar events access.
              The connection screen describes the requested permissions before
              sending you to Google. New consent replaces the permissions saved
              for your personal Google connection in the current workspace;
              permissions are not combined automatically. Choose the
              multiple-services option if you want to authorize them together.
            </p>
            <p>
              Connecting Google Analytics and Search Console in the Growth
              dashboard uses a separate grant for the workspace owner authorized to enter the admin dashboard. It
              requests read-only access to site traffic reports
              (analytics.readonly) and search performance (webmasters.readonly)
              to display the results in the dashboard.
            </p>
            <ul className="flex list-disc flex-col gap-2 pl-5">
              <li>
                OAuth tokens (access and refresh) for Gmail, Drive, and Calendar are stored encrypted with a
                server-held key and scoped to the user who connected the account and the current workspace.
              </li>
              <li>
                You can disconnect your personal Gmail, Drive, and
                Calendar connection from the integrations page. When the
                disconnection is confirmed, ZOOKA clears the stored authorization data for that connection
                and attempts to revoke the grant with Google. You can review
                and revoke access from your{" "}
                <a className="underline" href="https://myaccount.google.com/connections">
                  Google Account connections
                </a>
                .
              </li>
              <li>
                We do not sell your Google data, use it for advertising, or use
                it to train generalized AI models.
              </li>
              <li>
                Gmail, Drive, and Calendar tool results Chat or Agent uses may be
                sent to the model provider to generate a reply and may remain
                in your chat history after disconnection.
              </li>
              <li>
                ZOOKA will use and transfer information received from Google APIs
                only as permitted by the{" "}
                <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">
                  Google API Services User Data Policy
                </a>
                , including its Limited Use requirements.
              </li>
            </ul>

            <h2 className="font-semibold text-lg">Payments</h2>
            <p>
              Paid plans are processed by Stripe. We never see or store your
              card details; Stripe handles all payment data.
            </p>

            <h2 className="font-semibold text-lg">Data retention</h2>
            <p>
              Your chats and account data are retained while your account is
              active. You may request deletion of your account and associated
              data at any time by contacting us.
            </p>

            <h2 className="font-semibold text-lg">Your rights</h2>
            <p>
              You may request access to, correction of, or deletion of your
              personal data by contacting us below.
            </p>

            <h2 className="font-semibold text-lg">Contact</h2>
            <p>Questions about this policy: <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></p>
          </>
        )}
      </section>

      <footer className="text-muted-foreground flex gap-4 text-sm">
        <Link className="hover:underline" href="/terms">
          {ar ? "شروط الخدمة" : "Terms of Service"}
        </Link>
        <Link className="hover:underline" href="/pricing">
          {ar ? "الباقات والأسعار" : "Pricing"}
        </Link>
      </footer>
    </main>
    </>
  );
}

export default function PrivacyPage() {
  return (
    <Suspense fallback={null}>
      <PrivacyContent />
    </Suspense>
  );
}
