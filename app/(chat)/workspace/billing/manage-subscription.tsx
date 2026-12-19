"use client";

import { track } from "@vercel/analytics";
import { useState } from "react";

export function ManageSubscriptionButton({
  lang = "ar",
}: {
  lang?: "ar" | "en";
}) {
  const ar = lang === "ar";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plansHref, setPlansHref] = useState<string | null>(null);

  async function openPortal() {
    setPending(true);
    setError(null);
    setPlansHref(null);
    track("manage_subscription_clicked");
    try {
      const response = await fetch("/api/billing/portal", { method: "POST" });
      const data = (await response.json()) as {
        url?: string;
        error?: string;
        pricingUrl?: string;
      };
      if (data?.error === "stripe_customer_missing") {
        // Nothing to manage yet: name it, and offer the way forward.
        setError(
          ar
            ? "لا يوجد اشتراك مرتبط بحساب الدفع لهذه المساحة بعد."
            : "This workspace has no Stripe subscription to manage yet."
        );
        setPlansHref(data.pricingUrl ?? "/pricing");
        setPending(false);
        return;
      }
      if (!response.ok || !data?.url) {
        throw new Error(
          ar
            ? "تعذّر فتح إدارة الاشتراك."
            : "Unable to open subscription management"
        );
      }
      window.location.href = data.url;
    } catch (portalError) {
      setError(
        portalError instanceof Error
          ? portalError.message
          : ar
            ? "تعذّر فتح إدارة الاشتراك."
            : "Unable to open subscription management"
      );
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        className="bg-primary text-primary-foreground hover:bg-primary/90 w-fit rounded-full px-5 py-2.5 font-semibold shadow-sm transition-colors disabled:opacity-60"
        disabled={pending}
        onClick={openPortal}
        type="button"
      >
        {pending
          ? ar
            ? "جارٍ الفتح…"
            : "Opening…"
          : ar
            ? "إدارة الاشتراك"
            : "Manage subscription"}
      </button>
      {error && (
        <p className="text-destructive text-xs">
          {error}
          {plansHref && (
            <>
              {" "}
              <a className="underline" href={plansHref}>
                {ar ? "عرض الباقات" : "See plans"}
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
