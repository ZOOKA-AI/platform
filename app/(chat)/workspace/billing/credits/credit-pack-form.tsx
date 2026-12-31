"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { CREDIT_PACKS, creditsForUsd } from "@/lib/saas/credit-packs";

export function CreditPackForm({
  ar,
  organizationId,
  userId,
  ledgerUnavailableMessage,
}: {
  ar: boolean;
  organizationId: string;
  userId: string;
  ledgerUnavailableMessage: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<
    "checkout" | "ledger" | "workspace" | null
  >(null);
  const submitting = useRef(false);
  const attempts = useRef(new Map<string, string>());

  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        submitting.current = false;
        setBusy(false);
      }
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  function finishAttempt(key: string) {
    attempts.current.delete(key);
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // Storage is optional in restricted browsers.
    }
  }

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) {
      return;
    }
    const pack = new FormData(event.currentTarget).get("pack");
    if (typeof pack !== "string") {
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const key = `credit-topup:${organizationId}:${userId}:${pack}`;
      let attemptId = attempts.current.get(key) ?? crypto.randomUUID();
      try {
        attemptId = window.sessionStorage.getItem(key) || attemptId;
        window.sessionStorage.setItem(key, attemptId);
      } catch {
        // In-memory retries still reuse the attempt if tab storage is unavailable.
      }
      attempts.current.set(key, attemptId);
      const response = await fetch("/api/credits/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": attemptId,
        },
        body: JSON.stringify({ pack, displayedOrganizationId: organizationId }),
      });
      if (!response.ok) {
        if (
          response.status === 409 &&
          (await response.json()).error === "workspace_selection_changed"
        ) {
          submitting.current = false;
          setBusy(false);
          setError("workspace");
          return;
        }
        if (
          response.status === 503 &&
          (await response.json()).error === "credits_ledger_unavailable"
        ) {
          setError("ledger");
          return;
        }
        if (response.status === 400) {
          finishAttempt(key);
        }
        throw new Error("Checkout request failed");
      }
      const session = await response.json();
      const url = new URL(session.url);
      if (
        session.livemode !== false ||
        url.origin !== "https://checkout.stripe.com"
      ) {
        throw new Error("Unsafe checkout destination");
      }
      window.location.assign(url.toString());
      finishAttempt(key);
    } catch {
      submitting.current = false;
      setError("checkout");
      setBusy(false);
    }
  }
  if (error === "ledger") {
    return <p role="status">{ledgerUnavailableMessage}</p>;
  }
  return (
    <form className="flex flex-col gap-3" onSubmit={checkout}>
      <label htmlFor="pack">
        {ar ? "باقة رصيد الاختبار" : "Test credit pack"}
      </label>
      <select
        className="rounded-md border p-2"
        disabled={busy}
        id="pack"
        name="pack"
      >
        {CREDIT_PACKS.map((pack) => (
          <option key={pack.id} value={pack.id}>
            {ar
              ? `${creditsForUsd(pack.usd)} رصيد مقابل ${pack.usd} دولار`
              : `${creditsForUsd(pack.usd)} credits for USD ${pack.usd}`}
          </option>
        ))}
      </select>
      <button
        className="bg-primary text-primary-foreground w-fit rounded-md px-4 py-2"
        disabled={busy}
        type="submit"
      >
        {ar ? "متابعة إلى الدفع التجريبي" : "Continue to test checkout"}
      </button>
      {error === "workspace" && (
        <p role="alert">
          {ar
            ? "تغيّرت مساحة العمل. افتح المساحة الصحيحة ثم أعد المحاولة."
            : "Your workspace changed. Open the correct workspace and try again."}
        </p>
      )}
      {error === "checkout" && (
        <p role="alert">
          {ar
            ? "تعذر فتح الدفع التجريبي. أعد المحاولة لاحقًا."
            : "Test checkout could not be opened. Please try again later."}
        </p>
      )}
    </form>
  );
}
