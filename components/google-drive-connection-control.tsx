"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { GoogleWorkspaceConsentNotice } from "@/components/google-workspace-consent-notice";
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
            ? "يتطلب إعداد بيانات OAuth ومفتاح التشفير على الخادم."
            : "Server OAuth credentials and a token-encryption key are required."}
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
          {isArabic ? "متصل بمساحة العمل" : "Connected to workspace"}
        </span>
        {canManage && (
          <ConfirmDestructiveAction
            confirmLabel={isArabic ? "فصل" : "Disconnect"}
            description={
              isArabic
                ? "سيُزال اتصال Google Drive من مساحة العمل."
                : "The Google Drive connection will be removed from this workspace."
            }
            disabled={isDisconnecting}
            lang={lang}
            onConfirm={() => {
              disconnect();
            }}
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
          <>
            <GoogleWorkspaceConsentNotice access="choice" ar={isArabic} />
            <a
              className="text-xs underline"
              href="/api/integrations/google-drive/connect?access=read"
            >
              {isArabic
                ? "تحديث الربط للقراءة فقط"
                : "Reconnect with read-only access"}
            </a>
            <a
              className="text-xs underline"
              href="/api/integrations/google-drive/connect"
            >
              {isArabic
                ? "تحديث صلاحيات الربط الكامل"
                : "Reconnect with full access"}
            </a>
          </>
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
          ? "اطلب من مسؤول مساحة العمل إعداد الاتصال."
          : "Ask a workspace admin to connect Google Drive."}
      </span>
    );
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-2">
      <GoogleWorkspaceConsentNotice access="choice" ar={isArabic} />
      <a
        className="text-sm underline"
        href="/api/integrations/google-drive/connect?access=read"
      >
        {isArabic ? "ربط للقراءة فقط" : "Connect with read-only access"}
      </a>
      <Button asChild size="sm" variant="outline">
        <Link
          data-testid="google-drive-connect"
          href="/api/integrations/google-drive/connect"
          prefetch={false}
        >
          {isArabic
            ? "ربط بالصلاحيات الكاملة الموضّحة"
            : "Connect with the full permissions shown"}
        </Link>
      </Button>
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
