"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { ADMIN_PRIMARY_NAV } from "@/lib/admin/nav";

/**
 * The phone navigation: five destinations, always reachable with one thumb.
 *
 * The sidebar carries all seventeen sections, which is right on a laptop and unusable on a phone, so
 * the bottom bar holds the five primary destinations; the mobile disclosure contains the remaining
 * sections. The desktop sidebar stays visible from `lg` upward and this bar hides there.
 */

export function AdminBottomNav({ lang }: { lang: "ar" | "en" }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label={lang === "ar" ? "التنقل الرئيسي" : "Primary navigation"}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070d18]/95 backdrop-blur lg:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="grid grid-cols-5">
        {ADMIN_PRIMARY_NAV.map((item) => {
          const active =
            pathname === item.href ||
            (item.href !== "/admin" && pathname.startsWith(`${item.href}/`));
          return (
            <li key={item.href}>
              <Link
                aria-current={active ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] transition ${
                  active ? "text-violet-300" : "text-white/55 hover:text-white"
                }`}
                href={item.href}
              >
                <svg
                  aria-hidden
                  className="size-5"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.6"
                  viewBox="0 0 24 24"
                >
                  <path d={item.icon} />
                </svg>
                <span>{lang === "ar" ? item.labelAr : item.labelEn}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
