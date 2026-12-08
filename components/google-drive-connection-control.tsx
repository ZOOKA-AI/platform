"use client";

import { useRouter } from "next/navigation";
import { type ComponentProps, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { GoogleWorkspaceConsentNotice } from "@/components/google-workspace-consent-notice";
import { Button } from "@/components/ui/button";
import { reauthorizationUrl } from "@/lib/agent/connector-status";
import { savePendingTask } from "@/lib/agent/pending-task";
import { safeReturnPath } from "@/lib/integrations/settings-link";

type GoogleProduct = "google_drive" | "gmail" | "google_calendar";

/** Keep the original Chat and product through the existing Google consent route. */
export function GoogleConnectionLink({
  returnTo,
  providerId = "google_drive",
  access = "read",
  onClick,
  ...anchor
}: Omit<ComponentProps<"a">, "href"> & {
  returnTo?: string | null;
  providerId?: GoogleProduct;
  access?: "read" | "full";
}) {
  const back = safeReturnPath(returnTo);
  const chatId = back?.startsWith("/chat/") ? back.slice(6) : null;
  const base = reauthorizationUrl(providerId, back);
  const href =
    access === "read" && providerId !== "google_calendar"
      ? `${base}${base.includes("?") ? "&" : "?"}access=read`
      : base;

  return (
    <a
      {...anchor}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && chatId) {
          savePendingTask(chatId, providerId);
        }
      }}
    />
  );
}

export function GoogleDriveConnectionControl({
  configured,
  connected,
  canManage,
  lang,
  returnTo,
  requestedProvider = "google_drive",
}: {
  configured: boolean;
  connected: boolean;
  canManage: boolean;
  lang: "ar" | "en";
  returnTo?: string | null;
  requestedProvider?: GoogleProduct;
}) {
  const router = useRouter();
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const [revocationNotice, setRevocationNotice] = useState(false);
  const isArabic = lang === "ar";
  const hasReadOnlyChoice = requestedProvider !== "google_calendar";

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
      <div className="flex w-full min-w-0 flex-col items-end gap-2 sm:max-w-sm">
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
          <>
            <GoogleWorkspaceConsentNotice
              ar={isArabic}
              access={hasReadOnlyChoice ? "choice" : "full"}
            />
            {hasReadOnlyChoice && (
              <GoogleConnectionLink
                className="inline-flex min-h-11 items-center text-xs underline"
                returnTo={returnTo}
                providerId={requestedProvider}
                access="read"
              >
                {isArabic
                  ? "تحديث الربط للقراءة فقط"
                  : "Reconnect with read-only access"}
              </GoogleConnectionLink>
            )}
            <GoogleConnectionLink
              className="inline-flex min-h-11 items-center text-xs underline"
              returnTo={returnTo}
              providerId={requestedProvider}
              access="full"
            >
              {isArabic
                ? "تحديث صلاحيات الربط الكامل"
                : "Reconnect with full access"}
            </GoogleConnectionLink>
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
          ? "سجّل الدخول لربط حساب Google Drive الخاص بك."
          : "Sign in to connect your own Google Drive account."}
      </span>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col items-end gap-2 sm:max-w-sm">
      <GoogleWorkspaceConsentNotice
        ar={isArabic}
        access={hasReadOnlyChoice ? "choice" : "full"}
      />
      {hasReadOnlyChoice && (
        <Button
          asChild
          className="h-auto min-h-11 max-w-full whitespace-normal text-center"
          size="sm"
        >
          <GoogleConnectionLink
            data-testid="google-drive-connect"
            returnTo={returnTo}
            providerId={requestedProvider}
            access="read"
          >
            {isArabic ? "ربط للقراءة فقط" : "Connect with read-only access"}
          </GoogleConnectionLink>
        </Button>
      )}
      <Button
        asChild
        className="h-auto min-h-11 max-w-full whitespace-normal text-center"
        size="sm"
        variant={hasReadOnlyChoice ? "outline" : "default"}
      >
        <GoogleConnectionLink
          data-testid={hasReadOnlyChoice ? "google-drive-connect-full" : "google-drive-connect"}
          returnTo={returnTo}
          providerId={requestedProvider}
          access="full"
        >
          {isArabic
            ? "ربط بالصلاحيات الكاملة الموضّحة"
            : "Connect with the full permissions shown"}
        </GoogleConnectionLink>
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
