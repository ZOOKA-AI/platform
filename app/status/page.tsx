import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SiteHeader } from "@/components/marketing/site-header";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { SITE_URL } from "@/lib/site";
import { WebStatus } from "./web-status";

export const metadata: Metadata = {
  alternates: { canonical: `${SITE_URL}/status` },
  description:
    "نتيجة فحص الوصول إلى موقع زوكا من متصفحك. Check access to the ZOOKA AI web endpoint from your browser.",
  title: "حالة الوصول للموقع | Web status",
};

async function StatusContent() {
  const lang = await getLang();
  const ar = lang === "ar";

  return (
    <>
      <SiteHeader lang={lang} />
      <main
        className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 px-4 py-12 sm:px-6 sm:py-16"
        dir={dirOf(lang)}
        lang={lang}
        style={{ fontFamily: fontOf(lang) }}
      >
        <header className="space-y-3">
          <h1 className="text-3xl font-bold sm:text-4xl">
            {ar ? "حالة الوصول إلى زوكا" : "ZOOKA AI web status"}
          </h1>
          <p className="text-muted-foreground">
            {ar
              ? "يقيس هذا الفحص وصول متصفحك إلى نقطة الفحص في الموقع وقت المحاولة."
              : "This check measures whether your browser can reach the site's check endpoint at the time of the attempt."}
          </p>
        </header>
        <WebStatus lang={lang} />
        <noscript>
          <p className="text-muted-foreground text-sm">
            <a className="underline" href="/ping">
              {ar
                ? "افتح نقطة الفحص مباشرة"
                : "Open the check endpoint directly"}
            </a>
          </p>
        </noscript>
        <Link
          className="w-fit text-sm underline underline-offset-4"
          href="/contact"
        >
          {ar ? "تواصل معنا" : "Contact us"}
        </Link>
      </main>
    </>
  );
}

export default function StatusPage() {
  return (
    <Suspense fallback={null}>
      <StatusContent />
    </Suspense>
  );
}
