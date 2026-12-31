"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import { WorkspaceViewHomePanel } from "@/components/workspace-view-home-panel";
import { prepareWorkspaceDraft } from "@/lib/chat/workspace-draft";
import { MAX_CHAT_TEXT_LENGTH } from "@/lib/chat-input-limit";

export function WorkspaceStart({ userId }: { userId: string }) {
  const { lang, canUseAgentMode, isGuest, organizationId, workspaceRole } =
    useBilling();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  const t = (ar: string, en: string) => (lang === "ar" ? ar : en);

  function openComposer(task: boolean) {
    if (!organizationId || (task && (!canUseAgentMode || isGuest))) {
      return;
    }
    try {
      const href = prepareWorkspaceDraft(
        { userId, organizationId },
        input.current?.value ?? "",
        task
      );
      router.push(href);
    } catch {
      setFailed(true);
    }
  }

  const composer = (
    <form
      className="mt-3 max-w-2xl space-y-2 sm:mt-4"
      onSubmit={(event) => {
        event.preventDefault();
        openComposer(false);
      }}
    >
      <label className="sr-only" htmlFor="home-prompt">
        {t("اكتب طلبك", "Type your request")}
      </label>
      <input
        autoComplete="off"
        className="h-12 w-full min-w-0 rounded-xl border border-white/20 bg-white/10 px-3 text-base outline-none placeholder:text-indigo-100/80 focus-visible:ring-2 focus-visible:ring-sky-300"
        id="home-prompt"
        maxLength={MAX_CHAT_TEXT_LENGTH}
        placeholder={t(
          "ما الذي تريد إنجازه مع زوكا؟",
          "What can Zooka help you with?"
        )}
        ref={input}
      />
      <div className="grid grid-cols-3 gap-1.5 text-center text-xs font-semibold sm:gap-2 sm:text-sm">
        <button
          className="min-h-11 rounded-xl bg-indigo-500 px-1 py-1 hover:bg-indigo-400 focus-visible:ring-2 focus-visible:ring-sky-300"
          type="submit"
        >
          {t("اسأل زوكا", "Ask Zooka")}
        </button>
        {!isGuest && (
          <>
            <button
              aria-describedby={canUseAgentMode ? undefined : "home-task-limit"}
              className="min-h-11 rounded-xl border border-white/30 px-1 py-1 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-60"
              disabled={!canUseAgentMode}
              onClick={() => openComposer(true)}
              type="button"
            >
              {t("نفّذ مهمة", "Run a task")}
            </button>
            <Link
              className="flex min-h-11 items-center justify-center rounded-xl border border-white/30 px-1 py-1 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-sky-300"
              href="/workspace/documents"
              prefetch={false}
            >
              {t("افتح مستنداتك", "Open your documents")}
            </Link>
          </>
        )}
      </div>
      <p className="text-xs text-indigo-100">
        {t(
          "راجع طلبك في المحادثة قبل إرساله.",
          "Review your request in chat before sending."
        )}
        {!isGuest && !canUseAgentMode && (
          <Link
            className="ms-1 underline"
            href="/workspace/billing"
            id="home-task-limit"
            prefetch={false}
          >
            {t(
              "المهام غير متاحة حاليًا. راجع الباقة والاستخدام.",
              "Tasks unavailable. Check plan and usage."
            )}
          </Link>
        )}
      </p>
      {failed && (
        <p className="text-sm" role="alert">
          {t(
            "تعذّر نقل المسودة. انسخ طلبك وافتح المحادثة.",
            "Draft transfer failed. Copy your request and open chat."
          )}
        </p>
      )}
    </form>
  );

  return (
    <>
      {composer}
      <WorkspaceViewHomePanel
        canUseAgentMode={canUseAgentMode}
        isGuest={isGuest}
        lang={lang}
        organizationId={organizationId}
        role={workspaceRole}
        userId={userId}
      />
    </>
  );
}
