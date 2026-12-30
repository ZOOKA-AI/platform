"use client";

import { useCallback, useEffect, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { Button } from "@/components/ui/button";
import { loadIntegrationStatus } from "@/lib/integrations/status-fetch";

interface Status {
  configured: boolean;
  connected: boolean;
  accountName: string | null;
  lastError?: string | null;
  /** Present when one-click consent is available for this provider. */
  oneClick?: { needsShop: boolean } | null;
}

/**
 * Connect control for providers that use a pasted long-lived token
 * (Instagram page token today). It never shows "connected" unless the server
 * proves the token round trip, and it can disconnect (deleting the token).
 */
export function TokenConnectionControl({
  allowTokenReplacement = false,
  canConnect = true,
  provider,
  displayedOrganizationId,
  label,
  tokenHint,
  canManage,
  lang,
  onConnectionChange,
  showDisconnect = true,
}: {
  allowTokenReplacement?: boolean;
  canConnect?: boolean;
  provider: string;
  displayedOrganizationId: string;
  label: string;
  tokenHint: string;
  canManage: boolean;
  lang: "ar" | "en";
  onConnectionChange?: (connected: boolean) => void;
  showDisconnect?: boolean;
}) {
  const isArabic = lang === "ar";
  const [status, setStatus] = useState<Status | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [token, setToken] = useState("");
  const [shop, setShop] = useState("");

  const oneClickUrl = (() => {
    if (!status?.oneClick) {
      return null;
    }
    const base = `/api/integrations/${provider}/connect`;
    if (!status.oneClick.needsShop) {
      return base;
    }
    const value = shop.trim();
    return value ? `${base}?shop=${encodeURIComponent(value)}` : null;
  })();

  const load = useCallback(async () => {
    setStatusFailed(false);
    // Same bound as the OAuth card: never leave the panel waiting on a request that may not settle.
    const outcome = await loadIntegrationStatus<Status>(provider);
    if (!outcome.ok) {
      setStatusFailed(true);
      return;
    }
    setStatus(outcome.status);
  }, [provider]);

  useEffect(() => {
    load().catch(() => undefined);
    return () => undefined;
  }, [load]);

  const saveToken = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/integrations/${provider}/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-displayed-organization-id": displayedOrganizationId,
        },
        body: JSON.stringify({ token }),
      });
      const payload = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (
        !response.ok ||
        payload.connected !== true ||
        payload.encryptedRoundTrip === false
      ) {
        const code = typeof payload.error === "string" ? payload.error : "";
        const map: Record<string, string> = {
          workspace_selection_changed: isArabic
            ? "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة."
            : "Workspace changed. Refresh before continuing.",
          invalid_token: isArabic
            ? "التوكن قصير جدًا."
            : "That token is too short.",
          token_rejected: isArabic
            ? "المزوّد رفض التوكن."
            : "The provider rejected the token.",
          provider_unreachable: isArabic
            ? "تعذّر الوصول إلى المزوّد."
            : "Could not reach the provider.",
          upgrade_required: isArabic
            ? "تعذّر بدء الربط. حدّث الصفحة وتحقق من صلاحياتك في مساحة العمل."
            : "Could not start the connection. Refresh the page and check your workspace permissions.",
        };
        setError(
          map[code] ??
            (isArabic
              ? "تعذّر تأكيد حفظ المفتاح."
              : "Could not confirm the key was saved.")
        );
        return;
      }
      setToken("");
      setShowForm(false);
      setMessage(
        isArabic
          ? `تم ربط ${label}${payload.accountName ? ` · ${String(payload.accountName)}` : ""}`
          : `${label} connected${payload.accountName ? ` · ${String(payload.accountName)}` : ""}`
      );
      onConnectionChange?.(true);
      await load();
    } catch {
      setError(
        isArabic
          ? "تعذّر الوصول إلى زوكا للتحقق من المفتاح."
          : "Could not reach ZOOKA to verify the key."
      );
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/integrations/${provider}`, {
        method: "DELETE",
        headers: { "x-displayed-organization-id": displayedOrganizationId },
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(
          payload.error === "workspace_selection_changed"
            ? isArabic
              ? "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة."
              : "Workspace changed. Refresh before continuing."
            : isArabic
              ? "تعذّر فصل الحساب."
              : "Could not disconnect the account."
        );
        return;
      }
      setMessage(isArabic ? "تم فصل الحساب." : "Account disconnected.");
      setShowForm(false);
      setToken("");
      onConnectionChange?.(false);
      await load();
    } catch {
      setError(
        isArabic ? "تعذّر فصل الحساب." : "Could not disconnect the account."
      );
    } finally {
      setBusy(false);
    }
  };

  if (!canManage) {
    return (
      <p className="text-muted-foreground text-xs">
        {isArabic
          ? "سجّل الدخول لربط حساباتك الشخصية وإدارتها."
          : "Sign in to connect and manage your own accounts."}
      </p>
    );
  }

  if (!status && statusFailed) {
    return (
      <div className="flex flex-col items-start gap-1">
        <p className="text-destructive text-xs">
          {isArabic
            ? "تعذّر قراءة حالة هذا التكامل من الخادم."
            : "Could not read this integration's status."}
        </p>
        <Button
          onClick={() => {
            load();
          }}
          size="sm"
          variant="outline"
        >
          {isArabic ? "إعادة المحاولة" : "Retry"}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {status?.connected && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-emerald-700 dark:text-emerald-400">
            {isArabic ? "متصل" : "Connected"}
            {status.accountName ? ` · ${status.accountName}` : ""}
          </span>
          {showDisconnect && (
            <ConfirmDestructiveAction
              confirmLabel={isArabic ? "فصل" : "Disconnect"}
              description={
                isArabic
                  ? `سيُفصل حساب ${label} الخاص بك.`
                  : `Your own ${label} account will be disconnected.`
              }
              disabled={busy}
              lang={lang}
              onConfirm={() => {
                disconnect();
              }}
              title={isArabic ? `فصل ${label}؟` : `Disconnect ${label}?`}
            >
              <Button
                disabled={busy}
                size="sm"
                type="button"
                variant="destructive"
              >
                {isArabic ? "فصل" : "Disconnect"}
              </Button>
            </ConfirmDestructiveAction>
          )}
        </div>
      )}
      {canConnect ? (
        showForm ? (
          <div className="flex w-full flex-col gap-2">
            <input
              aria-label={
                isArabic ? `مفتاح الوصول لخدمة ${label}` : `${label} access key`
              }
              autoComplete="off"
              className="bg-background min-h-11 w-full rounded-md border px-3 text-base"
              dir="ltr"
              onChange={(event) => setToken(event.target.value)}
              placeholder={tokenHint}
              type="password"
              value={token}
            />
            <div className="flex gap-2">
              <Button
                className="min-h-11"
                disabled={busy || token.trim().length < 20}
                onClick={saveToken}
                size="sm"
              >
                {busy
                  ? isArabic
                    ? "جارٍ التحقّق…"
                    : "Verifying…"
                  : isArabic
                    ? "تحقّق واربط"
                    : "Verify and connect"}
              </Button>
              <Button
                className="min-h-11"
                onClick={() => {
                  setShowForm(false);
                  setToken("");
                  setError("");
                }}
                size="sm"
                variant="ghost"
              >
                {isArabic ? "إلغاء" : "Cancel"}
              </Button>
            </div>
          </div>
        ) : status?.connected ? (
          allowTokenReplacement && (
            <Button
              className="min-h-11"
              onClick={() => setShowForm(true)}
              size="sm"
              variant="outline"
            >
              {isArabic ? "تحديث مفتاح الوصول" : "Replace access key"}
            </Button>
          )
        ) : status?.oneClick ? (
          <div className="flex w-full flex-col gap-2">
            {status.oneClick.needsShop ? (
              <input
                aria-label={isArabic ? "اسم المتجر" : "Store name"}
                className="bg-background w-full rounded-md border px-2 py-1.5 text-xs"
                dir="ltr"
                onChange={(event) => setShop(event.target.value)}
                placeholder="mystore.myshopify.com"
                value={shop}
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                disabled={!oneClickUrl}
                onClick={() => {
                  if (oneClickUrl) {
                    window.location.assign(oneClickUrl);
                  }
                }}
                size="sm"
              >
                {isArabic ? `ربط ${label} بضغطة واحدة` : `Connect ${label}`}
              </Button>
              <Button
                onClick={() => setShowForm(true)}
                size="sm"
                variant="ghost"
              >
                {isArabic ? "متقدم: ربط بتوكن" : "Advanced: use a token"}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              {isArabic
                ? `ستُفتح صفحة ${label} الرسمية؛ وافق وستعود متصلاً دون نسخ أي مفتاح.`
                : `${label}'s own approval page opens; approve and you come back connected. No key to copy.`}
            </p>
          </div>
        ) : (
          <Button
            className="min-h-11"
            onClick={() => setShowForm(true)}
            size="sm"
            variant="outline"
          >
            {isArabic ? "ربط بمفتاح وصول" : "Connect with an access key"}
          </Button>
        )
      ) : (
        <p className="text-muted-foreground text-xs">
          {isArabic
            ? "الباقة الحالية لا تشمل ربط الخدمات."
            : "The current plan does not include service connections."}
        </p>
      )}
      {error ? <p className="text-destructive text-xs">{error}</p> : null}
      {message ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          {message}
        </p>
      ) : null}
    </div>
  );
}
