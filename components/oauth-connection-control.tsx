"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { Button } from "@/components/ui/button";
import { loadIntegrationStatus } from "@/lib/integrations/status-fetch";

interface Status {
  configured: boolean;
  connected: boolean;
  accountName: string | null;
  credentialSource?: "workspace";
}

export function OAuthConnectionControl({
  provider,
  displayedOrganizationId,
  label,
  tokenHint,
  canManage,
  lang,
  allowToken = true,
}: {
  provider: "github" | "vercel" | "x" | "meta" | "linkedin";
  displayedOrganizationId: string;
  label: string;
  tokenHint: string;
  canManage: boolean;
  lang: "ar" | "en";
  allowToken?: boolean;
}) {
  const isArabic = lang === "ar";
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [token, setToken] = useState("");

  const load = useCallback(async () => {
    setStatusFailed(false);
    // Bounded on purpose: a request that never settles has no error branch, so the card would sit on
    // "Checking…" forever with no way to retry. A timeout is rendered as a failed read instead.
    const outcome = await loadIntegrationStatus<Status>(provider);
    if (!outcome.ok) {
      setStatus(null);
      setStatusFailed(true);
      return;
    }
    setStatus(outcome.status);
  }, [provider]);

  useEffect(() => {
    load().catch(() => undefined);
    return () => undefined;
  }, [load]);

  const disconnect = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const target =
        status?.credentialSource === "workspace" ? "?credential=workspace" : "";
      const response = await fetch(`/api/integrations/${provider}${target}`, {
        method: "DELETE",
        headers: { "x-displayed-organization-id": displayedOrganizationId },
      });
      if (!response.ok) {
        setError(
          response.status === 409
            ? isArabic
              ? "تغيّر الاتصال قبل الفصل. راجع الحساب الحالي قبل تأكيد أي إجراء جديد."
              : "The connection changed before disconnecting. Review the current account before confirming a new action."
            : isArabic
              ? "تعذّر فصل الحساب."
              : "Could not disconnect the account."
        );
      }
    } catch {
      setError(
        isArabic ? "تعذّر فصل الحساب." : "Could not disconnect the account."
      );
    } finally {
      // A different grant may have replaced the one displayed. Refresh both
      // the account and the parent card, never repeat DELETE automatically.
      await load();
      setBusy(false);
      router.refresh();
    }
  };

  const saveToken = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/integrations/${provider}/token`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-displayed-organization-id": displayedOrganizationId,
        },
        body: JSON.stringify({ token }),
      });
      const data = (await response.json()) as {
        connected?: boolean;
        accountName?: string | null;
        encryptedRoundTrip?: boolean;
        error?: string;
      };
      if (!response.ok) {
        const messages: Record<string, { ar: string; en: string }> = {
          workspace_selection_changed: {
            ar: "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة.",
            en: "Workspace changed. Refresh before continuing.",
          },
          token_rejected: {
            ar: "التوكن مرفوض من المزوّد. تأكد من الصلاحيات.",
            en: "The provider rejected the token. Check its scopes.",
          },
          upgrade_required: {
            ar: "تعذّر بدء الربط. حدّث الصفحة وتحقق من صلاحياتك في مساحة العمل.",
            en: "Could not start the connection. Refresh the page and check your workspace permissions.",
          },
          provider_unreachable: {
            ar: "تعذّر الوصول للمزوّد. أعد المحاولة.",
            en: "Could not reach the provider. Try again.",
          },
          invalid_token: {
            ar: "التوكن قصير جدًا أو غير صالح.",
            en: "The token looks too short or invalid.",
          },
        };
        const selected = messages[data.error ?? ""] ?? {
          ar: "تعذّر الحفظ. راجع التوكن.",
          en: "Could not save. Check the token.",
        };
        setError(isArabic ? selected.ar : selected.en);
        return;
      }
      setToken("");
      setShowTokenForm(false);
      setMessage(
        isArabic
          ? `تم ربط ${label}${data.accountName ? ` بحساب ${data.accountName}` : ""} وتشفير التوكن.`
          : `${label} connected${data.accountName ? ` as ${data.accountName}` : ""} and encrypted.`
      );
      await load();
    } catch {
      setError(isArabic ? "تعذّر الحفظ." : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const errorNotice = error ? (
    <p className="text-destructive text-xs" role="alert">
      {error}
    </p>
  ) : null;
  if (!status) {
    if (statusFailed) {
      return (
        <div className="flex flex-col items-start gap-1">
          {errorNotice}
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
      <p className="text-muted-foreground text-xs">
        {isArabic ? "جارٍ التحقّق…" : "Checking…"}
      </p>
    );
  }

  const oneClickUnavailable = isArabic
    ? `الربط بضغطة واحدة مع ${label} غير متاح.`
    : `One-click connection to ${label} is unavailable.`;

  if (provider === "x" && !status.configured) {
    return (
      <div className="flex flex-col items-start gap-2">
        {errorNotice}
        <p className="text-muted-foreground text-xs">{oneClickUnavailable}</p>
        {status.connected ? (
          <p className="text-muted-foreground text-xs">
            {isArabic
              ? `الحساب المحفوظ: ${status.accountName ?? "X"}`
              : `Stored account: ${status.accountName ?? "X"}`}
          </p>
        ) : null}
        {canManage && status.connected ? (
          <ConfirmDestructiveAction
            confirmLabel={isArabic ? "فصل الحساب" : "Disconnect"}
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
            <Button disabled={busy} size="sm" variant="destructive">
              {isArabic ? "فصل الحساب" : "Disconnect"}
            </Button>
          </ConfirmDestructiveAction>
        ) : null}
      </div>
    );
  }

  if (status.connected) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-md border border-emerald-600/30 p-3">
        {errorNotice}
        <p className="text-xs font-medium">
          {status.credentialSource === "workspace"
            ? isArabic
              ? "بيانات الاتصال اليدوي محفوظة"
              : "Manual connection saved"
            : isArabic
              ? "حساب مربوط"
              : "Linked account"}
          {status.accountName ? ` · ${status.accountName}` : ""}
        </p>
        {!status.configured && (
          <p className="text-muted-foreground text-xs">{oneClickUnavailable}</p>
        )}
        {canManage ? (
          <ConfirmDestructiveAction
            confirmLabel={isArabic ? "فصل الحساب" : "Disconnect"}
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
            <Button disabled={busy} size="sm" variant="destructive">
              {busy
                ? isArabic
                  ? "جارٍ الفصل…"
                  : "Disconnecting…"
                : isArabic
                  ? "فصل الحساب"
                  : "Disconnect"}
            </Button>
          </ConfirmDestructiveAction>
        ) : null}
        {message ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-400">
            {message}
          </p>
        ) : null}
      </div>
    );
  }

  if (!canManage) {
    return (
      <p className="text-muted-foreground text-xs">
        {isArabic
          ? "سجّل الدخول لربط حساباتك الشخصية وإدارتها."
          : "Sign in to connect and manage your own accounts."}
      </p>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {status.configured ? (
        <Button asChild size="sm">
          <a href={`/api/integrations/${provider}/connect`}>
            {isArabic ? `ربط ${label} بضغطة` : `Connect ${label}`}
          </a>
        </Button>
      ) : (
        <p className="text-muted-foreground text-xs">{oneClickUnavailable}</p>
      )}
      {allowToken && showTokenForm ? (
        <div className="flex w-full flex-col gap-2">
          <input
            aria-label={`${label} token`}
            className="bg-background w-full rounded-md border px-2 py-1.5 text-xs"
            onChange={(event) => setToken(event.target.value)}
            placeholder={tokenHint}
            type="password"
            value={token}
          />
          <div className="flex gap-2">
            <Button
              disabled={busy || token.length < 20}
              onClick={saveToken}
              size="sm"
            >
              {busy
                ? isArabic
                  ? "جارٍ الحفظ…"
                  : "Saving…"
                : isArabic
                  ? "حفظ التوكن"
                  : "Save token"}
            </Button>
            <Button
              onClick={() => {
                setShowTokenForm(false);
                setError("");
              }}
              size="sm"
              variant="ghost"
            >
              {isArabic ? "إلغاء" : "Cancel"}
            </Button>
          </div>
        </div>
      ) : allowToken ? (
        <Button
          onClick={() => setShowTokenForm(true)}
          size="sm"
          variant="outline"
        >
          {isArabic ? "ربط بتوكن وصول" : "Connect with a token"}
        </Button>
      ) : null}
      {errorNotice}
      {message ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          {message}
        </p>
      ) : null}
    </div>
  );
}
