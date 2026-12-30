"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import Link from "next/link";
import Script from "next/script";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/i18n";

import { consentKey, read, save, watch } from "@/lib/settings/preferences";
import { cn } from "@/lib/utils";

// GA4 measurement ID. Override with NEXT_PUBLIC_GA_MEASUREMENT_ID so a new
// owner can point the site at their own property without a code change.
const GA_MEASUREMENT_ID =
  process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? "G-EJX3ENM55L";

const publicPerformancePaths = new Set(["/", "/about", "/pricing"]);

const publicPerformanceOnly: NonNullable<
  ComponentProps<typeof SpeedInsights>["beforeSend"]
> = (event) => {
  if (!URL.canParse(event.url, window.location.origin)) {
    return null;
  }
  const url = new URL(event.url, window.location.origin);
  if (
    url.origin !== window.location.origin ||
    !publicPerformancePaths.has(url.pathname)
  ) {
    return null;
  }
  return { ...event, url: `${url.origin}${url.pathname}`, route: url.pathname };
};

export function CookieConsent({
  inline = false,
  lang,
}: {
  inline?: boolean;
  lang: Lang;
}) {
  const [consent, setConsent] = useState<"accepted" | "rejected" | null>(null);

  const loaded = useRef(false);
  useEffect(
    () =>
      watch(() => {
        const value = read(consentKey);
        if (loaded.current && value !== "accepted") {
          window.location.reload();
          return;
        }
        loaded.current = value === "accepted";
        setConsent(value === "accepted" || value === "rejected" ? value : null);
      }),
    []
  );

  const saveConsent = (value: "accepted" | "rejected") => {
    if (!save(consentKey, value)) {
      setConsent("rejected");
    }
  };

  return (
    <>
      {consent === "accepted" && (
        <>
          <Analytics />
          {process.env.NEXT_PUBLIC_VERCEL_ENV === "production" && (
            <SpeedInsights beforeSend={publicPerformanceOnly} />
          )}
          <Script
            src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`}
            strategy="afterInteractive"
          />
          <Script id="ga4-init" strategy="afterInteractive">
            {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GA_MEASUREMENT_ID}', { send_page_view: true });`}
          </Script>
        </>
      )}
      {consent === null && (
        <aside
          aria-label={
            lang === "ar" ? "إعدادات ملفات الارتباط" : "Cookie preferences"
          }
          className={cn(
            "bg-background mx-auto flex max-w-3xl flex-col gap-3 rounded-xl border p-4 shadow-xl sm:flex-row sm:items-center sm:justify-between",
            inline
              ? "my-4 w-[calc(100%-1.5rem)]"
              : "fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 md:bottom-3"
          )}
          dir={lang === "ar" ? "rtl" : "ltr"}
          lang={lang}
          role="dialog"
        >
          <p className="text-sm leading-6">
            {lang === "ar"
              ? "نستخدم التخزين الضروري لتشغيل الموقع، والقياس الاختياري بعد موافقتك. "
              : "We use essential storage to run the site and optional analytics only with your consent. "}
            <Link className="underline" href="/cookies">
              {lang === "ar" ? "التفاصيل" : "Details"}
            </Link>
          </p>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              className="min-h-11 rounded-md border px-4 py-2.5 text-sm"
              onClick={() => saveConsent("rejected")}
              type="button"
            >
              {lang === "ar" ? "الضروري فقط" : "Necessary only"}
            </button>
            <button
              className="bg-foreground text-background min-h-11 rounded-md px-4 py-2.5 text-sm"
              onClick={() => saveConsent("accepted")}
              type="button"
            >
              {lang === "ar" ? "موافقة" : "Accept"}
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
