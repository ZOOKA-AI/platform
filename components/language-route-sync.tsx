"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { safeSameOriginPath } from "@/lib/auth/safe-callback";

export function currentLanguagePath(): string {
  return (
    safeSameOriginPath(
      `${window.location.pathname}${window.location.search}`
    ) ?? "/"
  );
}

/** Observe client transitions inside the language link's Suspense boundary. */
export function LanguageRouteSync({
  onChange,
}: {
  onChange: (path: string) => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (pathname === null || searchParams === null) {
      return;
    }
    // Read the visible URL after commit, preserving rewrites and query encoding.
    onChange(currentLanguagePath());
  }, [pathname, searchParams, onChange]);

  return null;
}
