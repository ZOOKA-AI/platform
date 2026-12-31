"use client";

import { track } from "@vercel/analytics";
import Link from "next/link";
import { getSession } from "next-auth/react";
import { useState } from "react";
import { useBilling } from "@/components/billing-provider";
import type { PaidWorkspacePlan } from "@/lib/saas/plans";

export function PricingCheckoutButton({
  plan,
  label,
  setupMessage,
}: {
  plan: PaidWorkspacePlan;
  label: string;
  setupMessage?: string;
}) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const { lang, organizationId, isGuest } = useBilling();

  async function beginCheckout() {
    setIsLoading(true);
    setError("");
    setNeedsWorkspace(false);
    track("click_upgrade", { plan });
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, displayedOrganizationId: organizationId }),
      });
      const result = (await response.json()) as {
        url?: string;
        error?: string;
      };

      if (
        response.status === 409 &&
        result.error === "This workspace already has a paid subscription"
      ) {
        window.location.assign("/workspace/billing");
        return;
      }
      if (
        response.status === 409 &&
        result.error === "workspace_selection_changed"
      ) {
        setNeedsWorkspace(true);
        setError(
          lang === "ar"
            ? "تغيّرت مساحة العمل. افتح المساحة الصحيحة ثم أعد اختيار الباقة."
            : "Your workspace changed. Open the correct workspace and select the plan again."
        );
        return;
      }
      if (response.status === 403 && result.error === "launch_allowlist_only") {
        setError(
          lang === "ar"
            ? "الاشتراكات المدفوعة متاحة لمساحات عمل محددة أثناء الإطلاق. مساحة عملك ليست ضمن المجموعة بعد."
            : "Paid subscriptions are available to selected workspaces during the launch. Your workspace is not included yet."
        );
        return;
      }
      if (
        response.status === 401 ||
        (response.status === 403 &&
          result.error === "Workspace admin access required")
      ) {
        // A regular workspace session is already known by the server layout.
        // NextAuth returns null on lookup failures, so do not let that lookup
        // turn a known member's role denial into a registration redirect.
        if (!(response.status === 403 && organizationId && isGuest === false)) {
          const session = await getSession();
          if (!session?.user || session.user.type === "guest") {
            window.location.assign("/register?next=%2Fpricing");
            return;
          }
        }
        if (!organizationId || response.status === 401) {
          setNeedsWorkspace(true);
          setError(
            lang === "ar"
              ? "افتح مساحة عملك أولاً ثم حاول اختيار الباقة مرة أخرى."
              : "Open your workspace before choosing a paid plan."
          );
        } else {
          setError(
            lang === "ar"
              ? "إدارة الفوترة متاحة فقط لمالكي مساحة العمل ومسؤوليها. اطلب من أحدهم تغيير الباقة."
              : "Billing is available only to workspace owners and admins. Ask one of them to change the plan."
          );
        }
        return;
      }
      if (response.status === 403) {
        setError(
          lang === "ar"
            ? "ليس لديك صلاحية بدء الدفع لهذه المساحة."
            : "You are not allowed to start checkout for this workspace."
        );
        return;
      }
      if (!response.ok || !result.url) {
        setError(
          lang === "ar"
            ? "تعذّر بدء الدفع. تحقّق من إعدادات الفوترة أو حاول مجدداً."
            : (result.error ?? "Unable to start checkout. Please try again.")
        );
        return;
      }
      track("checkout_started", { plan });
      window.location.assign(result.url);
    } catch {
      setError(
        lang === "ar"
          ? "تعذّر الاتصال بخدمة الدفع. حاول مجدداً."
          : "Unable to connect to billing. Please try again."
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        aria-busy={isLoading}
        className="bg-primary text-primary-foreground w-full rounded-md px-4 py-2 font-medium disabled:opacity-50"
        disabled={isLoading || Boolean(setupMessage)}
        onClick={beginCheckout}
        type="button"
      >
        {isLoading
          ? lang === "ar"
            ? "جارٍ التحويل للدفع…"
            : "Redirecting…"
          : label}
      </button>
      {setupMessage && (
        <p aria-live="polite" className="text-muted-foreground text-sm">
          {setupMessage}
        </p>
      )}
      {error && (
        <p aria-live="polite" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {needsWorkspace && (
        <Link className="w-fit text-sm underline" href="/workspace">
          {lang === "ar" ? "افتح مساحة عملك" : "Open your workspace"}
        </Link>
      )}
    </div>
  );
}
