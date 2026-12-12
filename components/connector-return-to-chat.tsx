"use client";

import Link from "next/link";
import { savePendingTask } from "@/lib/agent/pending-task";
import { safeReturnPath } from "@/lib/integrations/settings-link";

/** The chat verifies the current user's connection before resuming its request. */
export function ConnectorReturnToChat({
  returnTo,
  providerId,
  lang,
}: {
  returnTo: string;
  providerId: string;
  lang: "ar" | "en";
}) {
  const path = safeReturnPath(returnTo);
  if (!path) {
    return null;
  }
  const chatId = /^\/chat\/([A-Za-z0-9-]{1,64})$/.exec(path)?.[1];
  const isArabic = lang === "ar";

  return (
    <div
      className="bg-card flex flex-col gap-2 rounded-xl border p-4"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <p className="text-muted-foreground text-sm">
        {isArabic
          ? "بعد حفظ الاتصال، عُد إلى المحادثة لفحص حسابك ومتابعة طلبك. الأوامر التي تحتاج موافقة ستظل تنتظر موافقتك."
          : "After saving your connection, return to chat to check your account and continue your request. Actions that need approval will still wait for it."}
      </p>
      <Link
        className="hover:bg-accent inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-center text-sm font-medium"
        href={`${path}?connected=${encodeURIComponent(providerId)}`}
        onClick={() => {
          if (chatId) {
            savePendingTask(chatId, providerId);
          }
        }}
        prefetch={false}
      >
        {isArabic
          ? "فحص الاتصال ومتابعة المحادثة"
          : "Check connection and continue in chat"}
      </Link>
    </div>
  );
}
