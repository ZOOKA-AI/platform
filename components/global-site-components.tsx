"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CookieConsent } from "@/components/cookie-consent";
import { SecretTunnelConsole } from "@/components/secret-tunnel-console";
import { SiteFooter } from "@/components/site-footer";
import type { Lang } from "@/lib/i18n";

// The root layout sees the route group even on localized or nested auth pages.
// Keep first-visit choices accessible without covering any form controls.
function SiteConsent({ lang }: { lang: Lang }) {
  const segment = useSelectedLayoutSegment();
  return <CookieConsent inline={segment === "(auth)"} lang={lang} />;
}

export function GlobalSiteComponents({ year }: { year: number }) {
  const [lang, setLang] = useState<Lang>("ar");

  useEffect(() => {
    const savedLang = document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith("zooka_lang="))
      ?.split("=")[1];
    const nextLang = savedLang === "en" ? "en" : "ar";
    setLang(nextLang);
    document.documentElement.lang = nextLang;
    document.documentElement.dir = nextLang === "ar" ? "rtl" : "ltr";
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <SecretTunnelConsole />
      </Suspense>
      <Suspense fallback={null}>
        <SiteConsent lang={lang} />
      </Suspense>
      <SiteFooter lang={lang} year={year} />
    </>
  );
}
