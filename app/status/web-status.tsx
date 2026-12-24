"use client";

import { useEffect, useState } from "react";
import type { Lang } from "@/lib/i18n";
import { checkPublicWebEndpoint } from "@/lib/public-web-status";

interface CheckResult {
  available: boolean;
  checkedAt: Date;
}

export function WebStatus({ lang }: { lang: Lang }) {
  const [result, setResult] = useState<CheckResult | null>(null);
  const ar = lang === "ar";

  useEffect(() => {
    if (result) {
      return;
    }
    const controller = new AbortController();
    let active = true;

    async function check() {
      const available = await checkPublicWebEndpoint(controller);
      if (active) {
        setResult({ available, checkedAt: new Date() });
      }
    }

    check();
    return () => {
      active = false;
      controller.abort();
    };
  }, [result]);

  let status = ar ? "جارٍ التحقق…" : "Checking…";
  let indicator = "bg-muted-foreground";
  if (result?.available === true) {
    status = ar ? "استجابت نقطة الفحص" : "The check endpoint responded";
    indicator = "bg-green-500";
  } else if (result?.available === false) {
    status = ar
      ? "تعذر تأكيد الاستجابة من متصفحك"
      : "Your browser could not verify a response";
    indicator = "bg-amber-500";
  }

  return (
    <section className="bg-card rounded-2xl border p-5 sm:p-6">
      <h2 className="text-lg font-semibold">
        {ar ? "الوصول من متصفحك" : "Reachability from your browser"}
      </h2>
      <div aria-live="polite" className="mt-3 space-y-2" role="status">
        <p className="flex items-center gap-2 font-medium">
          <span
            aria-hidden
            className={`size-2.5 shrink-0 rounded-full ${indicator}`}
          />
          {status}
        </p>
        {result && (
          <p className="text-muted-foreground text-sm">
            {ar ? "وقت الفحص حسب جهازك" : "Check time on your device"}{" "}
            <time dateTime={result.checkedAt.toISOString()}>
              {new Intl.DateTimeFormat(lang, {
                dateStyle: "medium",
                timeStyle: "medium",
              }).format(result.checkedAt)}
            </time>
          </p>
        )}
      </div>
      <button
        className="hover:bg-muted mt-4 min-h-11 rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50"
        disabled={!result}
        onClick={() => setResult(null)}
        type="button"
      >
        {ar ? "أعد الفحص" : "Check again"}
      </button>
    </section>
  );
}
