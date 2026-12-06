"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import type { Lang } from "@/lib/i18n";
import {
  isStudioProviderNotReady,
  navigationSections,
  workspaceCapabilities,
} from "@/lib/navigation";

export function CapabilityGrid({
  lang,
  studioNotReady,
}: {
  lang: Lang;
  studioNotReady: boolean;
}) {
  const isArabic = lang === "ar";

  return (
    <nav
      aria-label={isArabic ? "إمكانات مساحة العمل" : "Workspace capabilities"}
      className="mx-auto w-full max-w-5xl px-4 pt-6 pb-8"
      dir={isArabic ? "rtl" : "ltr"}
      lang={lang}
    >
      <ul className="space-y-6">
        {navigationSections
          .map((section) => ({
            ...section,
            items: workspaceCapabilities.filter(
              (item) => item.section === section.id
            ),
          }))
          .filter((section) => section.items.length > 0)
          .map((section) => (
            <li key={section.id}>
              <h2 className="text-muted-foreground mb-3 text-sm font-semibold">
                {isArabic ? section.labelAr : section.labelEn}
              </h2>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const notReady = item.id === "studio" && studioNotReady;

                  return (
                    <li key={item.id}>
                      <Link
                        className="hover:bg-muted focus-visible:ring-ring flex min-h-28 flex-col items-center justify-center gap-3 rounded-xl border p-3 text-center transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        href={item.href}
                      >
                        {notReady && (
                          <span
                            className="rounded-full border px-2 py-0.5 text-[10px] leading-none"
                            data-testid="capability-studio-not-ready"
                          >
                            {isArabic ? "معالجة الفيديو غير متاحة" : "Video processing unavailable"}
                          </span>
                        )}
                        <Icon aria-hidden="true" className="size-6" />
                        <span className="text-sm font-medium">
                          {isArabic ? item.labelAr : item.labelEn}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
      </ul>
    </nav>
  );
}

export function WorkspaceCapabilities() {
  const { lang } = useBilling();
  const [studioNotReady, setStudioNotReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    fetch("/api/studio/providers", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          return null;
        }
        return (await response.json()) as { providers?: unknown };
      })
      .then((data) => {
        if (!cancelled && data) {
          setStudioNotReady(isStudioProviderNotReady(data.providers));
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  return <CapabilityGrid lang={lang} studioNotReady={studioNotReady} />;
}
