"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SessionProvider } from "next-auth/react";
import { Toaster } from "sonner";
import { GlobalSiteComponents } from "@/components/global-site-components";
import { PwaRegister } from "@/components/pwa-register";
import { TooltipProvider } from "@/components/ui/tooltip";

export function SiteShell({
  children,
  year,
}: {
  children: ReactNode;
  year: number;
}) {
  const pathname = usePathname();
  if (
    pathname === "/orphansservice/assistant" ||
    pathname === "/orphansservice/assistant/"
  )
    return children;
  return (
    <TooltipProvider>
      <Toaster position="top-center" />
      <SessionProvider>{children}</SessionProvider>
      <PwaRegister />
      <GlobalSiteComponents year={year} />
    </TooltipProvider>
  );
}
