"use client";

import { useState } from "react";

type Result = Record<string, unknown> | null;

/**
 * Two buttons on /admin/billing: who the Stripe account is (read-only), and the one-time setup
 * (prices, webhook, portal). The setup asks for confirmation; secrets never reach this page.
 */
export function StripeSetupPanel({ lang }: { lang: "ar" | "en" }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [error, setError] = useState<string | null>(null);
  // An in-page confirmation, not window.confirm: a native dialog blocks browser automation and
  // screen readers handle it poorly.
  const [confirming, setConfirming] = useState(false);
  const ar = lang === "ar";

  async function run(action: "stripe_account" | "stripe_setup") {
    setConfirming(false);
    setBusy(action);
    setError(null);
    try {
      const response = await fetch("/api/admin/control", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          action === "stripe_setup" ? { action, confirm: "SETUP" } : { action }
        ),
      });
      const json = (await response.json()) as Record<string, unknown>;
      if (response.ok) {
        setResult(json);
      } else {
        setError(String(json.error ?? response.status));
        setResult(null);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <p className="text-sm font-semibold text-white">
        {ar ? "إعداد الدفع (Stripe)" : "Payments setup (Stripe)"}
      </p>
      <p className="mt-1 text-[11px] text-white/50">
        {ar
          ? "يعمل بالمفتاح المخزّن في الإنتاج. الأسرار لا تظهر هنا ولا تُسجَّل."
          : "Runs with the key stored in production. Secrets are never shown or logged."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[12px] text-white/85 hover:bg-white/10 disabled:opacity-50"
          disabled={busy !== null}
          onClick={() => run("stripe_account")}
          type="button"
        >
          {busy === "stripe_account"
            ? "…"
            : ar
              ? "فحص حساب Stripe"
              : "Inspect Stripe account"}
        </button>
        {confirming ? null : (
          <button
            className="rounded-full bg-violet-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            disabled={busy !== null}
            onClick={() => setConfirming(true)}
            type="button"
          >
            {busy === "stripe_setup"
              ? "…"
              : ar
                ? "إعداد الأسعار والـ webhook"
                : "Set up prices and webhook"}
          </button>
        )}
      </div>
      {confirming ? (
        <div
          className="mt-3 rounded-xl border border-violet-400/30 bg-violet-500/10 p-3"
          role="alertdialog"
        >
          <p className="text-[12px] text-white/85">
            {ar
              ? "سيُنشأ سعرا Pro (19$) و Business (49$) الشهريان، وwebhook، وبوابة الاشتراكات في حساب Stripe الحالي. لا يتم خصم أي مبلغ."
              : "This creates the Pro ($19) and Business ($49) monthly prices, a webhook and the billing portal in the current Stripe account. Nothing is charged."}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              className="rounded-full bg-violet-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500"
              onClick={() => run("stripe_setup")}
              type="button"
            >
              {ar ? "تأكيد الإعداد" : "Confirm setup"}
            </button>
            <button
              className="rounded-full border border-white/15 px-3 py-1.5 text-[12px] text-white/70"
              onClick={() => setConfirming(false)}
              type="button"
            >
              {ar ? "إلغاء" : "Cancel"}
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="mt-3 text-[12px] text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <pre
          className="mt-3 overflow-x-auto rounded-lg bg-black/40 p-3 text-[11px] text-emerald-200"
          data-testid="stripe-setup-result"
          dir="ltr"
        >
          {JSON.stringify(result, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}
