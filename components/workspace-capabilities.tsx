"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import type { Lang } from "@/lib/i18n";
import {
  isStudioProviderNotReady,
  navigationSections,
  type WorkspaceNavigationRole,
  workspaceCapabilitiesFor,
} from "@/lib/navigation";

export function CapabilityGrid({
  lang,
  role,
  studioNotReady,
}: {
  lang: Lang;
  role?: WorkspaceNavigationRole;
  studioNotReady: boolean;
}) {
  const isArabic = lang === "ar";
  const workspaceCapabilities = workspaceCapabilitiesFor(role);

  return (
    <nav
      aria-label={isArabic ? "إمكانات مساحة العمل" : "Workspace capabilities"}
      className="mx-auto w-full max-w-5xl px-4 pt-6 pb-8"
      dir={isArabic ? "rtl" : "ltr"}
      lang={lang}
    >
      {/* Compact: sections sit side by side and each item is one short row, so the whole menu
          fits about one phone screen instead of a long column of half-empty card rows. */}
      <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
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
              <h2 className="text-muted-foreground mb-2 px-1 text-xs font-semibold">
                {isArabic ? section.labelAr : section.labelEn}
              </h2>
              <ul className="flex flex-col gap-2">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const notReady = item.id === "studio" && studioNotReady;

                  return (
                    <li key={item.id}>
                      <Link
                        className="hover:bg-muted focus-visible:ring-ring flex min-h-12 items-center gap-2.5 rounded-xl border px-3 py-2 text-start transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        href={item.href}
                      >
                        <Icon aria-hidden="true" className="size-5 shrink-0" />
                        <span className="flex min-w-0 flex-col">
                          <span className="text-sm font-medium">
                            {isArabic ? item.labelAr : item.labelEn}
                          </span>
                          {notReady && (
                            <span
                              className="text-muted-foreground truncate text-[10px] leading-tight"
                              data-testid="capability-studio-not-ready"
                            >
                              {isArabic
                                ? "معالجة الفيديو غير متاحة"
                                : "Video processing unavailable"}
                            </span>
                          )}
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
  const { lang, workspaceRole } = useBilling();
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

  return (
    <CapabilityGrid
      lang={lang}
      role={workspaceRole}
      studioNotReady={studioNotReady}
    />
  );
}
