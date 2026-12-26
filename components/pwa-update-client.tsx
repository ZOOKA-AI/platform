"use client";

import { RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Lang } from "@/lib/i18n";

const CHECK_INTERVAL = 10 * 60_000;
const MIN_CHECK_INTERVAL = 60_000;

/**
 * Registers the installable-app service worker (public/sw.js).
 *
 * Production only: a service worker in development can cache the local build
 * and hide freshly compiled assets, so it is skipped outside production.
 * Registration is silent and never blocks rendering or the network panel.
 */
export function PwaUpdateClient({
  lang,
  version,
}: {
  lang: Lang;
  version: string | null;
}) {
  const [available, setAvailable] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (process.env.NODE_ENV !== "production") {
      return;
    }
    if (!("serviceWorker" in navigator)) {
      return;
    }

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(() => {
          // Offline support is progressive: a failed registration must never
          // surface as an error to the user.
        });
    };

    if (document.readyState === "complete") {
      register();
      return;
    }

    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !version) {
      return;
    }
    let lastCheck = 0;
    let pending: AbortController | undefined;
    let disposed = false;

    async function check() {
      if (
        pending ||
        document.visibilityState !== "visible" ||
        !navigator.onLine ||
        Date.now() - lastCheck < MIN_CHECK_INTERVAL
      ) {
        return;
      }
      lastCheck = Date.now();
      pending = new AbortController();
      const timeout = window.setTimeout(() => pending?.abort(), 5000);
      try {
        const response = await fetch("/app-version.json", {
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal: pending.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { version?: unknown } | null;
          if (
            !disposed &&
            typeof data?.version === "string" &&
            /^[a-zA-Z0-9._-]{1,100}$/.test(data.version)
          ) {
            setAvailable(data.version === version ? null : data.version);
          }
        }
      } catch {
        // The application still works when the optional version check is unavailable.
      } finally {
        window.clearTimeout(timeout);
        pending = undefined;
      }
    }

    function onWorkerChange() {
      lastCheck = 0;
      check();
    }

    check();
    const interval = window.setInterval(check, CHECK_INTERVAL);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    navigator.serviceWorker?.addEventListener(
      "controllerchange",
      onWorkerChange
    );
    return () => {
      disposed = true;
      pending?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      navigator.serviceWorker?.removeEventListener(
        "controllerchange",
        onWorkerChange
      );
    };
  }, [version]);

  if (!available || available === version || available === dismissed) {
    return null;
  }
  const ar = lang === "ar";
  const checking = confirming === available;
  return (
    <aside className="bg-background text-foreground fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto flex max-w-lg flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-sm shadow-lg">
      <p className="font-medium" role="status">
        {checking
          ? ar
            ? "احفظ المسودات وأي عمل مفتوح أولًا. هل تريد إعادة تحميل الصفحة؟"
            : "Save any drafts and work in progress first. Reload this page?"
          : ar
            ? "تحديث جديد متاح"
            : "An update is available"}
      </p>
      <Link
        className="rounded underline underline-offset-4"
        href="/changelog"
        rel="noopener noreferrer"
        target="_blank"
      >
        {ar ? "ما الجديد" : "What's new"}
      </Link>
      <div className="ms-auto flex items-center gap-1">
        <button
          className="hover:bg-muted inline-flex min-h-11 items-center gap-2 rounded-md px-3 font-medium"
          onClick={() => {
            if (checking) {
              window.location.reload();
            } else {
              setConfirming(available);
            }
          }}
          type="button"
        >
          <RefreshCw aria-hidden="true" className="size-4" />
          {checking
            ? ar
              ? "تأكيد التحديث"
              : "Confirm refresh"
            : ar
              ? "حدّث الصفحة"
              : "Refresh"}
        </button>
        <button
          aria-label={
            checking
              ? ar
                ? "إلغاء التحديث"
                : "Cancel refresh"
              : ar
                ? "إخفاء تنبيه التحديث"
                : "Dismiss update notice"
          }
          className="hover:bg-muted grid size-11 place-items-center rounded-md"
          onClick={() =>
            checking ? setConfirming(null) : setDismissed(available)
          }
          type="button"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
    </aside>
  );
}
