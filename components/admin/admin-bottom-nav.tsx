"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * The phone navigation: five destinations, always reachable with one thumb.
 *
 * The sidebar carries all seventeen sections, which is right on a laptop and unusable on a phone, so
 * the bottom bar holds only the five the owner named. The desktop sidebar stays visible from `lg`
 * upward and this bar hides there, so the two never compete for the same space.
 */
const PRIMARY = [
  {
    href: "/admin",
    labelAr: "الرئيسية",
    labelEn: "Home",
    icon: "M3 10.5 12 3l9 7.5V21H3z",
  },
  {
    href: "/admin/users",
    labelAr: "المستخدمون",
    labelEn: "Users",
    icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm8 9a8 8 0 0 0-16 0",
  },
  {
    href: "/admin/agents",
    labelAr: "الوكلاء",
    labelEn: "Agents",
    icon: "M12 3v3m-7 4h14v9H5zm4 4h6",
  },
  {
    href: "/admin/integrations",
    labelAr: "التكاملات",
    labelEn: "Integrations",
    icon: "M8 3v6M16 3v6M5 9h14v6a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6z",
  },
  {
    href: "/admin/security",
    labelAr: "الإعدادات",
    labelEn: "Settings",
    icon: "M12 3l8 3v6c0 4.5-3.2 7.6-8 9-4.8-1.4-8-4.5-8-9V6z",
  },
];

export function AdminBottomNav({ lang }: { lang: "ar" | "en" }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label={lang === "ar" ? "التنقل الرئيسي" : "Primary navigation"}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070d18]/95 backdrop-blur lg:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="grid grid-cols-5">
        {PRIMARY.map((item) => {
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
