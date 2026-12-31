"use client";

import { useState } from "react";

import { HUB_ACCOUNTS, type HubAccount } from "@/lib/social-accounts";

export type { HubAccount, HubStatus } from "@/lib/social-accounts";

const CATEGORIES: { id: HubAccount["category"]; ar: string; en: string }[] = [
  { id: "social", ar: "الشبكات الاجتماعية", en: "Social Networks" },
  { id: "developer", ar: "منصات المطورين", en: "Developer Platforms" },
  { id: "community", ar: "المجتمع", en: "Community" },
  { id: "support", ar: "الدعم والتواصل", en: "Support" },
];

function PlatformIcon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      className="size-5 shrink-0"
      fill="currentColor"
      viewBox="0 0 24 24"
    >
      <path d={path} />
    </svg>
  );
}

type Lang = "ar" | "en";

const T = {
  ar: {
    copy: "نسخ",
    copied: "تم النسخ ✓",
    copyFailed: "تعذّر النسخ",
    copyLabel: (name: string) => `نسخ رابط ${name}`,
    share: "شارك الصفحة",
    shared: "تم ✓",
    shareTitle: "ZOOKA-AI — الحسابات الرسمية",
    shareText: "كل حسابات ZOOKA-AI الرسمية في مكان واحد.",
    site: "الموقع الرسمي ↗",
    pending: "قيد المراجعة",
    opensNewTab: "(يفتح في نافذة جديدة)",
  },
  en: {
    copy: "Copy",
    copied: "Copied ✓",
    copyFailed: "Copy failed",
    copyLabel: (name: string) => `Copy the ${name} link`,
    share: "Share this page",
    shared: "Done ✓",
    shareTitle: "ZOOKA-AI — Official accounts",
    shareText: "Every official ZOOKA-AI account in one place.",
    site: "Official website ↗",
    pending: "Under review",
    opensNewTab: "(opens in a new tab)",
  },
} as const;

function CopyButton({
  value,
  label,
  lang,
  compact = false,
}: {
  value: string;
  label: string;
  lang: Lang;
  compact?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const t = T[lang];

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // Clipboard can be refused (insecure context, permissions); say so
      // instead of looking like nothing happened.
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1800);
  }

  return (
    <button
      aria-label={label}
      className={
        compact
          ? "inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border px-2 text-xs text-inherit focus-visible:outline-2 focus-visible:outline-offset-2"
          : "text-foreground/80 hover:bg-muted hover:text-foreground focus-visible:ring-ring inline-flex min-h-10 min-w-16 shrink-0 items-center justify-center rounded-lg border px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
      }
      onClick={copy}
      type="button"
    >
      <span aria-live="polite">
        {state === "copied"
          ? t.copied
          : state === "failed"
            ? t.copyFailed
            : t.copy}
      </span>
    </button>
  );
}

function ShareButton({ lang }: { lang: Lang }) {
  const [state, setState] = useState<"idle" | "done">("idle");
  const t = T[lang];

  async function share() {
    const url = "https://zooka-ai.com/social";
    const data = {
      title: t.shareTitle,
      text: t.shareText,
      url,
    };
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share(data);
      } else {
        await navigator.clipboard.writeText(url);
      }
      setState("done");
      setTimeout(() => setState("idle"), 1800);
    } catch {
      setState("idle");
    }
  }

  return (
    <button
      className="hover:bg-muted min-h-11 rounded-lg border px-4 py-2 text-sm transition-colors"
      onClick={share}
      type="button"
    >
      <span aria-live="polite">{state === "done" ? t.shared : t.share}</span>
    </button>
  );
}

export function SocialHub({
  lang = "ar",
  compact = false,
}: {
  lang?: Lang;
  compact?: boolean;
}) {
  const t = T[lang];
  return (
    <div className={compact ? "flex flex-col gap-3" : "flex flex-col gap-10"}>
      {!compact && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          <ShareButton lang={lang} />
          <a
            className="hover:bg-muted inline-flex min-h-11 items-center rounded-lg border px-4 py-2 text-sm transition-colors"
            href="https://zooka-ai.com"
          >
            {t.site}
          </a>
        </div>
      )}

      {CATEGORIES.map((category) => {
        const items = HUB_ACCOUNTS.filter((a) => a.category === category.id);
        if (items.length === 0) {
          return null;
        }

        return (
          <section
            className={compact ? "flex flex-col gap-2" : "flex flex-col gap-4"}
            key={category.id}
          >
            <div className="flex items-baseline justify-between gap-3 border-b pb-2">
              <h2
                className={
                  compact ? "text-sm font-semibold" : "text-lg font-semibold"
                }
              >
                {lang === "ar" ? category.ar : category.en}
              </h2>
              <span
                className={
                  compact
                    ? "text-xs opacity-80"
                    : "text-muted-foreground text-xs"
                }
                lang={lang === "ar" ? "en" : "ar"}
              >
                {lang === "ar" ? category.en : category.ar}
              </span>
            </div>

            <ul
              className={
                compact
                  ? "flex flex-col divide-y"
                  : "grid grid-cols-1 gap-3 md:grid-cols-2"
              }
            >
              {items.map((account) => {
                const live = account.status === "live" && account.href;
                return (
                  <li
                    className={
                      compact
                        ? "flex min-w-0 items-center justify-between gap-2 py-2"
                        : "flex min-w-0 items-center justify-between gap-3 rounded-xl border p-3 sm:p-4"
                    }
                    key={account.id}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={
                          compact
                            ? "shrink-0 opacity-80"
                            : "text-muted-foreground shrink-0"
                        }
                      >
                        <PlatformIcon path={account.path} />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {live ? (
                            <a
                              className="hover:underline focus-visible:underline"
                              href={account.href}
                              rel="me noopener noreferrer"
                              target="_blank"
                            >
                              {account.label}
                              <span className="sr-only"> {t.opensNewTab}</span>
                            </a>
                          ) : (
                            account.label
                          )}
                        </p>
                        {/* Handles are Latin: isolate them LTR so "@zooka_ai" never renders as "zooka_ai@" inside RTL. */}
                        <p
                          className={
                            compact
                              ? "text-xs break-all opacity-80"
                              : "text-muted-foreground text-xs break-all"
                          }
                        >
                          <bdi dir="ltr">{account.handle}</bdi>
                        </p>
                        {(
                          lang === "ar"
                            ? account.note
                            : (account.noteEn ?? account.note)
                        ) ? (
                          <p
                            className={
                              compact
                                ? "mt-1 text-xs leading-relaxed opacity-90"
                                : "mt-1 text-xs leading-relaxed text-amber-700 dark:text-amber-400"
                            }
                          >
                            {lang === "ar"
                              ? account.note
                              : (account.noteEn ?? account.note)}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    {live ? (
                      <CopyButton
                        compact={compact}
                        label={t.copyLabel(account.label)}
                        lang={lang}
                        value={account.href as string}
                      />
                    ) : (
                      <span
                        className={
                          compact
                            ? "shrink-0 rounded-full border px-2 py-1 text-xs"
                            : "shrink-0 rounded-full border border-amber-600/50 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-400"
                        }
                      >
                        {t.pending}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
