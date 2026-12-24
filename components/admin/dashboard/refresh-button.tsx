"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/** Re-reads the server data. It reports the refresh it actually performed. */
export function RefreshButton({
  label,
  generatedAt,
}: {
  label: string;
  generatedAt: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [at, setAt] = useState(generatedAt);

  return (
    <button
      className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-white/80 transition hover:bg-white/10 disabled:opacity-50"
      disabled={pending}
      onClick={() =>
        startTransition(() => {
          router.refresh();
          setAt(new Date().toISOString());
        })
      }
      title={`${label} · ${at}`}
      type="button"
    >
      <span aria-hidden className={pending ? "animate-spin" : ""}>
        ↻
      </span>
      {pending ? "…" : label}
    </button>
  );
}
