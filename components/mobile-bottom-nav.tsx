"use client";

import { LayoutGrid, Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useBilling } from "@/components/billing-provider";
import { useSidebar } from "@/components/ui/sidebar";
import {
  isWorkspaceNavigationPath,
  normalizeWorkspaceNavigationPath,
  primaryNavigationCenters,
  type WorkspaceNavigationRole,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

/**
 * Persistent primary-center navigation below the docked sidebar's lg breakpoint.
 *
 * Hidden on chat screens, where the composer owns the bottom of the screen, and
 * admin screens, whose layout supplies its own fixed navigation. "More" opens
 * the full sidebar, so nothing reachable on desktop is lost on mobile.
 */
export function MobileBottomNav({
  isPlatformAdmin,
  role,
}: {
  isPlatformAdmin: boolean;
  role?: WorkspaceNavigationRole;
}) {
  const pathname = normalizeWorkspaceNavigationPath(usePathname() ?? "/");
  const { lang } = useBilling();
  const { setOpenMobile } = useSidebar();
  const ar = lang === "ar";

  if (
    !isWorkspaceNavigationPath(pathname) ||
    pathname === "/" ||
    pathname.startsWith("/chat/") ||
    (isPlatformAdmin &&
      (pathname === "/admin" || pathname.startsWith("/admin/")))
  ) {
    return null;
  }

  const items = primaryNavigationCenters(isPlatformAdmin, role);
  const toolsActive = pathname === "/workspace/home";

  return (
    <>
      {/* Keeps the last content row clear of the fixed bar. */}
      <div
        aria-hidden="true"
        className="h-[calc(3.5rem+env(safe-area-inset-bottom))] lg:hidden"
      />
      <nav
        aria-label={ar ? "التنقل الرئيسي" : "Main navigation"}
        className="bg-background/90 fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        dir={ar ? "rtl" : "ltr"}
      >
        <ul className="mx-auto grid max-w-md grid-cols-6">
          <li>
            <Link
              aria-current={toolsActive ? "page" : undefined}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-1 text-[11px]",
                toolsActive
                  ? "text-primary font-semibold"
                  : "text-muted-foreground"
              )}
              data-testid="mobile-tools-link"
              href="/workspace/home"
            >
              <LayoutGrid aria-hidden="true" className="size-5" />
              {ar ? "الأدوات" : "Tools"}
            </Link>
          </li>
          {items.map((item) => {
            const active =
              item.href !== "/" &&
              (pathname === item.href || pathname.startsWith(`${item.href}/`));
            return (
              <li key={item.id}>
                <Link
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-1 text-[11px]",
                    active
                      ? "font-semibold text-violet-400"
                      : "text-muted-foreground"
                  )}
                  data-center={item.id}
                  data-testid={`mobile-center-${item.id}`}
                  href={item.href}
                >
                  <item.icon aria-hidden="true" className="size-5" />
                  {ar ? item.labelAr : item.labelEn}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              aria-label={ar ? "المزيد" : "More"}
              className="text-muted-foreground flex min-h-14 w-full flex-col items-center justify-center gap-1 text-[11px]"
              onClick={() => setOpenMobile(true)}
              type="button"
            >
              <Menu aria-hidden="true" className="size-5" />
              {ar ? "المزيد" : "More"}
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
