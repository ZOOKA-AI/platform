"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { CookieConsent } from "@/components/cookie-consent";
import { SiteHeader } from "@/components/marketing/site-header";
import { SecretTunnelConsole } from "@/components/secret-tunnel-console";
import { SiteFooter } from "@/components/site-footer";
import type { Lang } from "@/lib/i18n";
import { hidesPublicHeader } from "@/lib/site-nav";

export function PublicSiteHeader({ lang }: { lang: Lang }) {
  const pathname = usePathname() ?? "/";
  return hidesPublicHeader(pathname) ? null : <SiteHeader lang={lang} />;
}

export function GlobalSiteComponents({
  lang,
  year,
}: {
  lang: Lang;
  year: number;
}) {
  return (
    <>
      <Suspense fallback={null}>
        <SecretTunnelConsole />
      </Suspense>
      <SiteFooter lang={lang} year={year} />
      <CookieConsent lang={lang} />
    </>
  );
}
