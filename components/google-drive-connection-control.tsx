"use client";

import { useRouter } from "next/navigation";
import { type ComponentProps, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { GoogleWorkspaceConsentNotice } from "@/components/google-workspace-consent-notice";
import { Button } from "@/components/ui/button";
import {
  googleConnectUrl,
  type WorkspaceGoogleProvider,
} from "@/lib/agent/connector-status";
import { savePendingTask } from "@/lib/agent/pending-task";
import { safeReturnPath } from "@/lib/integrations/settings-link";

/** Keep the original Chat and product through the existing Google consent route. */
export function GoogleConnectionLink({
  returnTo,
  providerId = "google_drive",
  access = "read",
  combined = false,
  onClick,
  ...anchor
}: Omit<ComponentProps<"a">, "href"> & {
  returnTo?: string | null;
  providerId?: WorkspaceGoogleProvider;
  combined?: boolean;
  access?: "read" | "full";
}) {
  const back = safeReturnPath(returnTo);
  const chatId = back?.startsWith("/chat/") ? back.slice(6) : null;
  const href = googleConnectUrl(combined ? null : providerId, back, access);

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
  hasGoogleGrant = connected,
  canManage,
  lang,
  returnTo,
  requestedProvider = "google_drive",
}: {
  configured: boolean;
  connected: boolean;
  hasGoogleGrant?: boolean;
  canManage: boolean;
  lang: "ar" | "en";
  returnTo?: string | null;
  requestedProvider?: WorkspaceGoogleProvider;
}) {
  const router = useRouter();
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const [revocationNotice, setRevocationNotice] = useState(false);
  const isArabic = lang === "ar";
  const isGmail = requestedProvider === "gmail";
  const isCalendar = requestedProvider === "google_calendar";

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
            ? "ربط Google غير متاح حاليًا. حاول لاحقًا."
            : "Connecting Google is currently unavailable. Try again later."}
        </span>
      </div>
    );
  }

  if (!canManage) {
    return (
      <span className="text-muted-foreground max-w-56 text-end text-xs">
        {isArabic
          ? "سجّل الدخول لربط حساب Google الخاص بك."
          : "Sign in to connect your own Google account."}
      </span>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col items-end gap-2 sm:max-w-sm">
      {connected && (
        <span data-testid="google-drive-status">
          {isArabic ? "حسابك متصل" : "Your account is connected"}
        </span>
      )}
      <GoogleWorkspaceConsentNotice
        access={isCalendar ? "full" : isGmail ? "choice" : "read"}
        ar={isArabic}
        provider={requestedProvider}
      />
      <Button
        asChild
        className="h-auto min-h-11 max-w-full text-center whitespace-normal"
        size="sm"
      >
        <GoogleConnectionLink
          access={isCalendar ? "full" : "read"}
          data-testid="google-drive-connect"
          providerId={requestedProvider}
          returnTo={returnTo}
        >
          {isCalendar
            ? isArabic
              ? "ربط أحداث التقويم"
              : "Connect calendar events"
            : isArabic
              ? "ربط للقراءة فقط"
              : "Connect with read-only access"}
        </GoogleConnectionLink>
      </Button>
      {isGmail && (
        <GoogleConnectionLink
          access="full"
          className="inline-flex min-h-11 items-center text-xs underline"
          data-testid="google-drive-connect-full"
          providerId="gmail"
          returnTo={returnTo}
        >
          {isArabic
            ? "ربط Gmail للقراءة والإرسال"
            : "Connect Gmail for reading and sending"}
        </GoogleConnectionLink>
      )}
      <details className="w-full text-sm">
        <summary className="cursor-pointer">
          {isArabic
            ? "ربط عدة خدمات Google معًا"
            : "Connect multiple Google services"}
        </summary>
        <GoogleWorkspaceConsentNotice
          access={isCalendar ? "full" : "choice"}
          ar={isArabic}
        />
        <div className="flex flex-col items-start gap-1">
          {requestedProvider !== "google_calendar" && (
            <GoogleConnectionLink
              access="read"
              className="inline-flex min-h-11 items-center underline"
              combined
              providerId={requestedProvider}
              returnTo={returnTo}
            >
              {isArabic ? "قراءة Gmail وDrive" : "Read Gmail and Drive"}
            </GoogleConnectionLink>
          )}
          <GoogleConnectionLink
            access="full"
            className="inline-flex min-h-11 items-center underline"
            combined
            providerId={requestedProvider}
            returnTo={returnTo}
          >
            {isArabic
              ? "ربط Gmail وDrive والتقويم بالصلاحيات الموضّحة"
              : "Connect Gmail, Drive and Calendar with the permissions shown"}
          </GoogleConnectionLink>
        </div>
      </details>
      {hasGoogleGrant && (
        <ConfirmDestructiveAction
          confirmLabel={isArabic ? "فصل" : "Disconnect"}
          description={
            isArabic
              ? "سيُفصل اتصال Google الخاص بك وجميع صلاحياته المحفوظة لهذه المساحة."
              : "Your personal Google connection and its saved permissions for this workspace will be disconnected."
          }
          disabled={isDisconnecting}
          lang={lang}
          onConfirm={() => {
            disconnect();
          }}
          title={
            isArabic ? "فصل حساب Google؟" : "Disconnect your Google account?"
          }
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
      {error && <span className="text-destructive text-xs">{error}</span>}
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
