"use client";

import Cookies from "js-cookie";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import {
  currentLanguagePath,
  LanguageRouteSync,
} from "@/components/language-route-sync";

function languageNavigation(lang: "ar" | "en", path: string | null) {
  // Only the bare landing pair uses alternate URLs. A root query can carry an
  // app prompt or mode and must stay with the current page.
  const onLanding = path === "/" || path === "/ar" || path === null;
  const target: "ar" | "en" = lang === "ar" ? "en" : "ar";
  const href = onLanding
    ? target === "en"
      ? "/"
      : "/ar"
    : target === "en"
      ? `/en?next=${encodeURIComponent(path ?? "/")}`
      : (path ?? "/");
  return { target, href };
}

/**
 * A crawlable language link with a full navigation after choosing a language.
 * The URL is read after mount and on interaction. A suspended route observer
 * keeps persistent footer links current without blocking the static anchor.
 */
export function LanguageToggle({
  lang,
  className,
}: {
  lang: "ar" | "en";
  className?: string;
}) {
  const [path, setPath] = useState<string | null>(null);

  useEffect(() => {
    setPath(currentLanguagePath());
  }, []);

  const { target, href } = languageNavigation(lang, path);
  const label = target === "ar" ? "العربية" : "English";

  function syncNavigation(anchor: HTMLAnchorElement) {
    const nextPath = currentLanguagePath();
    const navigation = languageNavigation(lang, nextPath);
    setPath(nextPath);
    // Update the real anchor before a native modified click or context menu can use it.
    anchor.setAttribute("href", navigation.href);
    return navigation;
  }

  return (
    <Link
      aria-label={target === "ar" ? "التبديل إلى العربية" : "Switch to English"}
      className={
        className ??
        "border-border bg-background hover:bg-muted absolute end-4 top-4 z-10 inline-flex min-h-11 items-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors"
      }
      href={href}
      hrefLang={target}
      onClick={(event) => {
        if (event.defaultPrevented) {
          return;
        }
        const navigation = syncNavigation(event.currentTarget);
        Cookies.set("zooka_lang", navigation.target, {
          path: "/",
          expires: 365,
          sameSite: "lax",
        });
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        ) {
          return;
        }
        // Both languages need a new document: a client transition can reuse the
        // current page/layout and keep the old language after the cookie changes.
        event.preventDefault();
        window.location.assign(navigation.href);
      }}
      onContextMenu={(event) => {
        syncNavigation(event.currentTarget);
      }}
      onFocus={(event) => {
        syncNavigation(event.currentTarget);
      }}
      onMouseEnter={(event) => {
        syncNavigation(event.currentTarget);
      }}
      prefetch={false}
      rel="alternate"
    >
      {label}
      <Suspense fallback={null}>
        <LanguageRouteSync onChange={setPath} />
      </Suspense>
    </Link>
  );
}
