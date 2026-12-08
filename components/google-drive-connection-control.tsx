"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { Button } from "@/components/ui/button";

export function GoogleDriveConnectionControl({
  configured,
  connected,
  canManage,
  lang,
}: {
  configured: boolean;
  connected: boolean;
  canManage: boolean;
  lang: "ar" | "en";
}) {
  const router = useRouter();
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const [revocationNotice, setRevocationNotice] = useState(false);
  const isArabic = lang === "ar";

  const disconnect = async () => {
    setIsDisconnecting(true);
    setError("");
    try {
      const response = await fetch("/api/integrations/google-drive", {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error("disconnect");
      }
      const result = (await response.json()) as {
        disconnected: boolean;
        revoked: boolean;
      };
      if (!result.disconnected) {
        setError(
          isArabic
            ? "تغيّر الاتصال أثناء الفصل وما زال متصلاً. حاول مجدداً."
            : "The connection changed while disconnecting and is still active. Please try again."
        );
        router.refresh();
        return;
      }
      setRevocationNotice(!result.revoked);
      router.refresh();
    } catch {
      setError(
        isArabic
          ? "تعذّر فصل Google Drive. حاول مجدداً."
          : "Google Drive could not be disconnected. Please try again."
      );
    } finally {
      setIsDisconnecting(false);
    }
  };

  if (!configured) {
    return (
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-muted-foreground rounded-full border px-3 py-1 text-xs">
          {isArabic ? "غير متاح" : "Unavailable"}
        </span>
        <span className="text-muted-foreground max-w-56 text-end text-xs">
          {isArabic
            ? "ربط Google Drive غير متاح حاليًا. حاول لاحقًا."
            : "Connecting Google Drive is currently unavailable. Try again later."}
        </span>
      </div>
    );
  }

  if (connected) {
    return (
      <div className="flex shrink-0 flex-col items-end gap-2">
        <span
          className="rounded-full border px-3 py-1 text-xs"
          data-testid="google-drive-status"
        >
          {isArabic ? "حسابك متصل" : "Your account is connected"}
        </span>
        {canManage && (
          <ConfirmDestructiveAction
            confirmLabel={isArabic ? "فصل" : "Disconnect"}
            description={
              isArabic
                ? "سيُفصل حساب Google Drive الخاص بك."
                : "Your own Google Drive account will be disconnected."
            }
            disabled={isDisconnecting}
            lang={lang}
            onConfirm={() => void disconnect()}
            title={isArabic ? "فصل Google Drive؟" : "Disconnect Google Drive?"}
          >
            <Button
              disabled={isDisconnecting}
              size="sm"
              type="button"
              variant="destructive"
            >
              {isDisconnecting
                ? isArabic
                  ? "جارٍ الفصل…"
                  : "Disconnecting…"
                : isArabic
                  ? "فصل"
                  : "Disconnect"}
            </Button>
          </ConfirmDestructiveAction>
        )}
        {canManage && (
          <Link
            className="text-xs underline"
            href="/api/integrations/google-drive/connect"
          >
            {isArabic
              ? "تحديث صلاحيات Gmail والتقويم"
              : "Update Gmail and Calendar permissions"}
          </Link>
        )}
        <span className="text-muted-foreground max-w-64 text-end text-xs">
          {isArabic
            ? "الاتصال المحفوظ لا يؤكد نجاح العمليات؛ اختبر كل خدمة بعد الموافقة."
            : "Stored authorization is not a live health check; test each service after consent."}
        </span>
        {error && <span className="text-destructive text-xs">{error}</span>}
      </div>
    );
  }

  if (!canManage) {
    return (
      <span className="text-muted-foreground max-w-56 text-end text-xs">
        {isArabic
          ? "سجّل الدخول لربط حساب Google Drive الخاص بك."
          : "Sign in to connect your own Google Drive account."}
      </span>
    );
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-2">
      <Button asChild size="sm" variant="outline">
        <Link
          data-testid="google-drive-connect"
          href="/api/integrations/google-drive/connect"
        >
          {isArabic ? "ربط Google Drive" : "Connect Google Drive"}
        </Link>
      </Button>
      <p className="text-muted-foreground max-w-64 text-end text-[11px]">
        {isArabic
          ? "نفس الموافقة تشمل جيميل (قراءة وإرسال) وتقويم Google (إنشاء المواعيد)."
          : "The same consent covers Gmail (read and send) and Google Calendar (create events)."}
      </p>
      {revocationNotice && (
        <p className="text-muted-foreground max-w-64 text-end text-xs">
          {isArabic
            ? "تم الفصل من التطبيق، لكن تعذّر تأكيد الإلغاء لدى Google. أزل وصول Zooka من"
            : "Disconnected in this app, but Google could not confirm revocation. Remove Zooka access from"}{" "}
          <a
            className="underline"
            href="https://myaccount.google.com/permissions"
            rel="noopener noreferrer"
            target="_blank"
          >
            {isArabic ? "أذونات حساب Google" : "Google Account permissions"}
          </a>
          .
        </p>
      )}
    </div>
  );
}
