"use client";

import { LayoutGrid, Pin, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import type { Lang } from "@/lib/i18n";
import {
  type WorkspaceNavigationRole,
  normalizeWorkspaceNavigationIds,
  workspaceNavigationFor,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

const featured = [
  {
    id: "chat",
    ar: "ابدأ محادثة أو اختر نموذجًا",
    en: "Start a chat or choose a model",
  },
  {
    id: "projects",
    ar: "نظّم عملك واستكمل مشاريعك",
    en: "Organize and resume your work",
  },
  {
    id: "studio",
    ar: "صمّم وأنشئ محتوى بصريًا",
    en: "Design and create visual content",
  },
  {
    id: "agents",
    ar: "أنشئ وكلاء وتابع مهامهم",
    en: "Create agents and track their work",
  },
  { id: "skills", ar: "اكتشف مهارات زوكا", en: "Explore Zooka’s skills" },
  {
    id: "schedules",
    ar: "جدول المهام المتكررة",
    en: "Schedule recurring work",
  },
  {
    id: "integrations",
    ar: "اربط حساباتك وخدماتك",
    en: "Connect accounts and services",
  },
  {
    id: "live-browser",
    ar: "افتح جلسة تصفح مباشرة",
    en: "Open a live browser session",
  },
];

const accents: Record<string, string> = {
  chat: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
  projects: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
  studio: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300",
  agents: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  skills: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  automation: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  integrations: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

function normalizeSearch(text: string) {
  return text
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670ـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

export function WorkspaceLauncher({
  isPlatformAdmin,
  lang,
  role,
  storageKey,
}: {
  isPlatformAdmin: boolean;
  lang: Lang;
  role: WorkspaceNavigationRole;
  storageKey: string;
}) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [pinned, setPinned] = useState<string[]>([]);
  const { canUseAgentMode, isGuest } = useBilling();
  const ar = lang === "ar";
  const t = (arabic: string, english: string) => (ar ? arabic : english);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(
        localStorage.getItem(storageKey) ?? "[]"
      );
      if (Array.isArray(saved)) {
        setPinned(
          normalizeWorkspaceNavigationIds(
            saved.filter((id): id is string => typeof id === "string")
          )
        );
      }
    } catch {
      // The launcher remains usable when browser storage is unavailable.
    }
  }, [storageKey]);

  function togglePin(id: string) {
    const next = pinned.includes(id)
      ? pinned.filter((entry) => entry !== id)
      : [id, ...pinned];
    setPinned(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Keep the user's choice for the current page if storage is unavailable.
    }
  }

  const permitted = workspaceNavigationFor(isPlatformAdmin, role).filter(
    (item) => item.id !== "home"
  );
  const byId = new Map(permitted.map((item) => [item.id, item]));
  const ordered = [
    ...new Set([...pinned, ...featured.map((item) => item.id)]),
  ].flatMap((id) => byId.get(id) ?? []);
  const rest = permitted.filter((item) => !ordered.includes(item));
  const words = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const tools = showAll || searching ? ordered.concat(rest) : ordered;
  const results = searching
    ? tools.filter((item) => {
        const description = featured.find((entry) => entry.id === item.id);
        const searchable = normalizeSearch(
          `${item.labelAr} ${item.labelEn} ${item.href} ${description?.ar ?? ""} ${description?.en ?? ""}`
        );
        return words.every((word) => searchable.includes(word));
      })
    : tools;

  return (
    <section
      aria-labelledby="workspace-tools-title"
      className="min-w-0 scroll-mt-3 space-y-3 md:space-y-4"
      data-testid="workspace-launcher"
      id="workspace-tools"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2
          className="flex items-center gap-2 font-semibold text-lg sm:text-xl"
          id="workspace-tools-title"
        >
          <LayoutGrid
            aria-hidden="true"
            className="size-[18px] shrink-0 text-primary"
          />
          {t("أدوات مساحة العمل", "Workspace tools")}
        </h2>
        {rest.length > 0 && !searching && (
          <button
            aria-controls="workspace-tool-results"
            aria-expanded={showAll}
            className="hover:bg-muted focus-visible:ring-ring min-h-11 shrink-0 rounded-lg px-2 font-medium text-foreground text-xs focus-visible:ring-2 focus-visible:outline-none sm:px-3 sm:text-sm"
            onClick={() => setShowAll(!showAll)}
            type="button"
          >
            {showAll
              ? t("عرض اختصاراتي", "Show shortcuts")
              : t("كل الأدوات", "All tools")}
          </button>
        )}
      </div>
      <div className="focus-within:border-primary/60 focus-within:ring-primary/20 relative flex min-h-12 items-center rounded-xl border bg-card/85 text-muted-foreground focus-within:ring-2">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-3.5 size-[18px]"
        />
        <input
          aria-controls="workspace-tool-results"
          aria-label={t("ابحث عن أداة", "Search tools")}
          className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent py-3 ps-11 pe-3 text-base text-foreground outline-none [&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("ابحث عن أداة أو صفحة…", "Search for a tool or page…")}
          type="search"
          value={query}
        />
        {query && (
          <button
            aria-label={t("مسح البحث", "Clear search")}
            className="hover:bg-muted focus-visible:ring-ring me-1 grid size-11 shrink-0 place-items-center rounded-lg focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => setQuery("")}
            type="button"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      {searching && (
        <p
          aria-live="polite"
          className={
            results.length > 0
              ? "sr-only"
              : "rounded-xl border border-dashed p-4 text-muted-foreground text-sm"
          }
        >
          {results.length > 0
            ? t(
                `عدد النتائج: ${results.length.toLocaleString(lang)}`,
                `Results: ${results.length}`
              )
            : t(
                "مفيش أدوات مطابقة. جرّب كلمة تانية.",
                "No matching tools. Try a different term."
              )}
        </p>
      )}
      <ul
        className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4"
        id="workspace-tool-results"
      >
        {results.map((item) => {
          const description = featured.find((entry) => entry.id === item.id);
          const label = t(item.labelAr, item.labelEn);
          const isPinned = pinned.includes(item.id);
          const href =
            item.id === "work-assistant" && !canUseAgentMode
              ? isGuest
                ? "/pricing"
                : "/workspace/billing"
              : item.href;
          return (
            <li className="relative min-w-0" data-tool={item.id} key={item.id}>
              <Link
                className="group hover:border-primary/45 hover:bg-card focus-visible:ring-ring flex min-h-[7.25rem] h-full flex-col items-start gap-2 rounded-2xl border bg-card/75 p-3 text-start transition-colors focus-visible:ring-2 focus-visible:outline-none sm:p-4"
                href={href}
                prefetch={false}
              >
                <span
                  className={cn(
                    "grid size-9 place-items-center rounded-xl sm:size-10",
                    accents[item.section] ?? "bg-muted text-foreground"
                  )}
                >
                  <item.icon
                    aria-hidden="true"
                    className="size-[18px] sm:size-5"
                  />
                </span>
                <span className="w-full break-words font-semibold text-[13px] leading-snug sm:text-sm">
                  {label}
                </span>
                {description && (
                  <span className="-mt-1 text-muted-foreground text-[11px] leading-snug sm:text-xs">
                    {t(description.ar, description.en)}
                  </span>
                )}
              </Link>
              <button
                aria-label={t(`تثبيت ${label}`, `Pin ${label}`)}
                aria-pressed={isPinned}
                className={cn(
                  "hover:bg-muted focus-visible:ring-ring absolute end-0.5 top-0.5 grid size-11 place-items-center rounded-xl focus-visible:ring-2 focus-visible:outline-none sm:end-1 sm:top-1",
                  isPinned ? "text-primary" : "text-muted-foreground"
                )}
                onClick={() => togglePin(item.id)}
                type="button"
              >
                <Pin
                  aria-hidden="true"
                  className={cn("size-3.5", isPinned && "fill-current")}
                />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
