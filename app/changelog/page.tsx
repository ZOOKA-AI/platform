import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AppOptions } from "@/components/pwa-install";
import { getLang } from "@/lib/i18n";

export const metadata: Metadata = { title: "ما الجديد | What's new" };

const updates = {
  ar: [
    "يمكنك تثبيت زوكا من الصفحة الرئيسية أو من القائمة الجانبية إذا كان متصفحك يدعم التثبيت.",
    "تعرض مساحة العمل حالات المهام والموافقات في مكان واحد.",
    "توضح إعدادات التكاملات حالة الربط وإعادة الاتصال والأدلة المتاحة على القراءة.",
    "عند توفر نسخة جديدة، يمكنك اختيار تحديث الصفحة في الوقت المناسب لك.",
  ],
  en: [
    "Install Zooka from the home page or sidebar on supported browsers.",
    "See task progress and pending approvals from your workspace.",
    "Integration settings show which connections need attention and when a read was verified.",
    "When a new version is available, refresh the page when you're ready.",
  ],
};

async function Changes() {
  const lang = await getLang();
  const ar = lang === "ar";
  return (
    <main className="mx-auto max-w-2xl px-5 py-14 sm:py-20">
      <h1 className="text-3xl font-semibold">
        {ar ? "ما الجديد في زوكا" : "What's new in Zooka"}
      </h1>
      <section
        aria-labelledby="release-v6"
        className="bg-card mt-8 rounded-xl border p-6"
      >
        <h2 className="text-xl font-medium" id="release-v6">
          {ar ? "الإصدار السادس" : "Version 6"}
        </h2>
        <ul className="text-muted-foreground mt-4 list-disc space-y-3 ps-5">
          {updates[lang].map((update) => (
            <li key={update}>{update}</li>
          ))}
        </ul>
      </section>
      <div className="mt-6">
        <AppOptions lang={lang} />
      </div>
      <Link
        className="mt-6 inline-block underline underline-offset-4"
        href="/workspace/home"
      >
        {ar ? "العودة إلى مساحة العمل" : "Back to workspace"}
      </Link>
    </main>
  );
}

export default function ChangelogPage() {
  return (
    <Suspense fallback={null}>
      <Changes />
    </Suspense>
  );
}
