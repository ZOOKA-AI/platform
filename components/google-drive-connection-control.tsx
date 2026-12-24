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
          ? "سجّل الدخول لربط حساب Google الخاص بك."
          : "Sign in to connect your own Google account."}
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
      {isGmail && (
        <GoogleConnectionLink
          className="inline-flex min-h-11 items-center text-xs underline"
          data-testid="google-drive-connect-full"
          providerId="gmail"
          returnTo={returnTo}
          access="full"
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
          ar={isArabic}
          access={isCalendar ? "full" : "choice"}
        />
        <div className="flex flex-col items-start gap-1">
          {requestedProvider !== "google_calendar" && (
            <GoogleConnectionLink
              className="inline-flex min-h-11 items-center underline"
              combined
              returnTo={returnTo}
              providerId={requestedProvider}
              access="read"
            >
              {isArabic ? "قراءة Gmail وDrive" : "Read Gmail and Drive"}
            </GoogleConnectionLink>
          )}
          <GoogleConnectionLink
            className="inline-flex min-h-11 items-center underline"
            combined
            returnTo={returnTo}
            providerId={requestedProvider}
            access="full"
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
          onConfirm={() => void disconnect()}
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
