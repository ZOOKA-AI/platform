"use client";

import { useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import { unstable_serialize } from "swr/infinite";
import { readChatVisibility, updateChatVisibility } from "@/app/(chat)/actions";
import { useBilling } from "@/components/billing-provider";
import {
  type ChatHistory,
  getChatHistoryPaginationKey,
} from "@/components/sidebar-history";
import type { VisibilityType } from "@/components/visibility-selector";

export function useChatVisibility({
  chatId,
  initialVisibilityType,
}: {
  chatId: string;
  initialVisibilityType: VisibilityType;
}) {
  const { lang, organizationId } = useBilling();
  const { mutate, cache } = useSWRConfig();
  const key = [organizationId, chatId, "visibility"] as const;
  const { data: visibilityType } = useSWR<VisibilityType>(key, null, {
    fallbackData: initialVisibilityType,
  });

  const historyKey = unstable_serialize(getChatHistoryPaginationKey);
  const refreshChatHistory = async () => {
    // Let SWR discard a late refresh if a newer visibility change won.
    await mutate<VisibilityType>(
      key,
      async (current) => {
        const previous = cache.get(historyKey)?.data;
        const pages = await mutate<ChatHistory[]>(historyKey).catch(
          () => undefined
        );
        const saved = pages?.[0]?.chats.find(
          (chat) => chat.id === chatId && chat.organizationId === organizationId
        );
        // SWR Infinite can reuse cached later pages (or stale data on error).
        const visibility =
          saved && pages !== previous && !cache.get(historyKey)?.error
            ? saved.visibility
            : await readChatVisibility(chatId).catch(() => null);
        return visibility ?? current ?? initialVisibilityType;
      },
      false
    );
  };

  const setVisibilityType = async (visibility: VisibilityType) => {
    const pages: ChatHistory[] | undefined = cache.get(historyKey)?.data;
    // The new chat on / has no row until its first message. The sidebar
    // can also be open there, so saved conversations still need confirmation.
    if (
      window.location.pathname === "/" &&
      !pages?.some((page) => page.chats.some((chat) => chat.id === chatId))
    ) {
      await mutate(key, visibility, false);
      return;
    }

    const confirmed = await updateChatVisibility({ chatId, visibility }).catch(
      () => null
    );
    if (confirmed) {
      await mutate(key, confirmed, false);
    }
    if (!confirmed) {
      toast.error(
        lang === "ar"
          ? "تعذّر تأكيد تغيير خصوصية المحادثة. أعد المحاولة."
          : "Could not confirm the privacy change. Please try again."
      );
    } else if (confirmed !== visibility) {
      toast.error(
        lang === "ar"
          ? "تظل المحادثات التي تتضمن نشاط المتصفح أو تشغيل الكود خاصة."
          : "Chats with browser activity or code execution stay private."
      );
    }
    await mutate(historyKey);
  };

  return {
    visibilityType: visibilityType ?? initialVisibilityType,
    setVisibilityType,
    refreshChatHistory,
  };
}

// Only the active saved conversation has an authoritative page snapshot.
// Sidebar items can have older data and a draft has no server state yet.
export function useActiveChatVisibility({
  chatId,
  initialVisibilityType,
  saved,
}: {
  chatId: string;
  initialVisibilityType: VisibilityType;
  saved: boolean;
}) {
  const result = useChatVisibility({ chatId, initialVisibilityType });
  const { organizationId } = useBilling();
  const { mutate } = useSWRConfig();
  const applied = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!saved) {
      applied.current = null;
      return;
    }
    const key = [organizationId, chatId, "visibility"] as const;
    const snapshot = JSON.stringify([
      organizationId,
      chatId,
      initialVisibilityType,
    ]);
    if (applied.current !== snapshot) {
      applied.current = snapshot;
      mutate(key, initialVisibilityType, false);
      return;
    }

    // A hidden Next.js page keeps its original props. When its effects
    // reconnect, preserve confirmed changes and fetch the owner's latest
    // state. SWR discards a late read if a newer mutation won the race.
    mutate<VisibilityType>(
      key,
      async (current) =>
        (await readChatVisibility(chatId).catch(() => null)) ??
        current ??
        initialVisibilityType,
      false
    );
  }, [saved, organizationId, chatId, initialVisibilityType, mutate]);
  return result;
}
