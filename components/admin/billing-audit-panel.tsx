"use client";

import { useState } from "react";

/** Runs the read-only billing audit and shows its totals, findings and the rows that need a look. */
export function BillingAuditPanel({ lang }: { lang: "ar" | "en" }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ar = lang === "ar";

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/control", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "billing_audit" }),
      });
      const json = (await response.json()) as Record<string, unknown>;
      if (response.ok) {
        setResult(json.audit as Record<string, unknown>);
      } else {
        setError(String(json.error ?? response.status));
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <p className="text-sm font-semibold text-white">
        {ar ? "تدقيق الاشتراكات (قراءة فقط)" : "Subscription audit (read-only)"}
      </p>
      <p className="mt-1 text-[11px] text-white/50">
        {ar
          ? "يصنّف كل اشتراك حسب المالك والخطة ويطابقه مع Stripe. لا يغيّر أي اشتراك أو استحقاق."
          : "Classifies every subscription by owner and plan and checks it against Stripe. Changes nothing."}
      </p>
      <button
        className="mt-3 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[12px] text-white/85 hover:bg-white/10 disabled:opacity-50"
        disabled={busy}
        onClick={run}
        type="button"
      >
        {busy ? "…" : ar ? "تشغيل التدقيق" : "Run audit"}
      </button>
      {error ? (
        <p className="mt-3 text-[12px] text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <pre
          className="mt-3 max-h-96 overflow-auto rounded-lg bg-black/40 p-3 text-[11px] text-emerald-200"
          data-testid="billing-audit-result"
          dir="ltr"
        >
          {JSON.stringify(result, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}
