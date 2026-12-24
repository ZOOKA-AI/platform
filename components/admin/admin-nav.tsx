"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  ADMIN_NAV,
  ADMIN_PRIMARY_NAV,
  type AdminNavItem,
  GROUP_LABELS,
} from "@/lib/admin/nav";

const primaryHrefs = new Set<string>(
  ADMIN_PRIMARY_NAV.map((item) => item.href)
);

export function AdminNav({
  lang,
  mobile = false,
}: {
  lang: "ar" | "en";
  mobile?: boolean;
}) {
  const pathname = usePathname();
  const groups: AdminNavItem["group"][] = [
    "command",
    "platform",
    "operations",
    "governance",
  ];

  const items = mobile
    ? ADMIN_NAV.filter((item) => !primaryHrefs.has(item.href))
    : ADMIN_NAV;
  const visibleGroups = groups.filter((group) =>
    items.some((item) => item.group === group)
  );
  const additionalLabel =
    lang === "ar"
      ? "أقسام إضافية للوحة القيادة"
      : "Additional command center sections";
  const fullLabel =
    lang === "ar" ? "أقسام لوحة القيادة" : "Command center sections";

  const nav = (
    <nav
      aria-label={mobile ? additionalLabel : fullLabel}
      className="space-y-4"
    >
      {visibleGroups.map((group) => (
        <div key={group}>
          <p className="px-2 pb-1 text-[10px] tracking-wider text-white/30 uppercase">
            {lang === "ar" ? GROUP_LABELS[group].ar : GROUP_LABELS[group].en}
          </p>
          <ul className="space-y-0.5">
            {items
              .filter((item) => item.group === group)
              .map((item) => {
                const active =
                  pathname === item.href ||
                  (mobile && pathname.startsWith(`${item.href}/`));
                return (
                  <li key={item.href}>
                    <Link
                      aria-current={active ? "page" : undefined}
                      className={[
                        "flex items-center justify-between rounded-lg px-2 py-1.5 text-xs transition",
                        active
                          ? "bg-white/10 text-white"
                          : "text-white/60 hover:bg-white/5 hover:text-white",
                        mobile ? "min-h-11" : "",
                      ].join(" ")}
                      href={item.href}
                    >
                      <span>{lang === "ar" ? item.labelAr : item.labelEn}</span>
                      {item.ready ? null : (
                        <span className="rounded bg-amber-500/20 px-1 text-[9px] text-amber-300">
                          {lang === "ar" ? "لاحقًا" : "later"}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </nav>
  );

  if (!mobile) {
    return nav;
  }

  return (
    <details key={pathname}>
      <summary className="min-h-11 cursor-pointer rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300">
        {lang === "ar" ? "المزيد من الأقسام" : "More sections"}
      </summary>
      <div className="mt-2 max-h-[50dvh] overflow-y-auto rounded-lg border border-white/10 p-2">
        {nav}
      </div>
    </details>
  );
}
