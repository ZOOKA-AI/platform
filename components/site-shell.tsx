"use client";

import { usePathname } from "next/navigation";
import {
  SessionContext,
  type SessionContextValue,
  SessionProvider,
} from "next-auth/react";
import { type ReactNode, Suspense } from "react";
import { Toaster } from "sonner";
import { GlobalSiteComponents } from "@/components/global-site-components";
import { PwaInstallProvider } from "@/components/pwa-install";
import { SiteFooter } from "@/components/site-footer";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Lang } from "@/lib/i18n";
import { isOrphansWidgetPath } from "@/lib/orphans/widget-route";

interface ShellProps {
  children: ReactNode;
  year: number;
  lang: Lang;
  // RootLayout composes this server-only registration slot; only mount it on non-widget routes.
  pwaRegister: ReactNode;
}

function RoutedShell({
  children,
  year,
  pwaRegister,
}: Pick<ShellProps, "children" | "year" | "pwaRegister">) {
  const pathname = usePathname();
  if (isOrphansWidgetPath(pathname)) {
    return children;
  }
  return (
    <>
      <Toaster position="top-center" />
      <PwaInstallProvider>
        <SessionProvider>{children}</SessionProvider>
      </PwaInstallProvider>
      {pwaRegister}
      <GlobalSiteComponents year={year} />
    </>
  );
}

const pendingSession: SessionContextValue = {
  data: null,
  status: "loading",
  update: () => Promise.resolve(null),
};

function StaticShell({
  children,
  year,
  lang,
}: Omit<ShellProps, "pwaRegister">) {
  if (
    typeof window !== "undefined" &&
    isOrphansWidgetPath(window.location.pathname)
  ) {
    return children;
  }
  // Dynamic routes can prerender before Next knows their pathname. Render the
  // public shell without starting session discovery or mounting global effects.
  return (
    <>
      <SessionContext.Provider value={pendingSession}>
        {children}
      </SessionContext.Provider>
      <SiteFooter lang={lang} year={year} />
    </>
  );
}

export function SiteShell({ children, year, lang, pwaRegister }: ShellProps) {
  return (
    <TooltipProvider>
      <Suspense
        fallback={
          <StaticShell lang={lang} year={year}>
            {children}
          </StaticShell>
        }
      >
        <RoutedShell pwaRegister={pwaRegister} year={year}>
          {children}
        </RoutedShell>
      </Suspense>
    </TooltipProvider>
  );
}
