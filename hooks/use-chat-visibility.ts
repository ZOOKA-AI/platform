"use client";

import { toast } from "sonner";
import { useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import { unstable_serialize } from "swr/infinite";
import { updateChatVisibility } from "@/app/(chat)/actions";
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
  const { mutate, cache } = useSWRConfig();
  const history: ChatHistory = cache.get("/api/history")?.data;

  const { data: localVisibility, mutate: setLocalVisibility } = useSWR(
    `${chatId}-visibility`,
    null,
    {
      fallbackData: initialVisibilityType,
    }
  );

  const visibilityType = useMemo(() => {
    if (!history) {
      return localVisibility;
    }
    const chat = history.chats.find((currentChat) => currentChat.id === chatId);
    if (!chat) {
      return "private";
    }
    return chat.visibility;
  }, [history, chatId, localVisibility]);

  const setVisibilityType = async (updatedVisibilityType: VisibilityType) => {
    try {
      const result = await updateChatVisibility({ chatId, visibility: updatedVisibilityType });
      if (result === "denied") {
        toast.error("تعذّرت مشاركة هذه المحادثة الخاصة. / This private conversation cannot be shared.");
        return;
      }
      await setLocalVisibility(updatedVisibilityType);
      await mutate(unstable_serialize(getChatHistoryPaginationKey));
    } catch {
      toast.error("تعذّر تحديث المشاركة. / Could not update sharing.");
    }
  };

  return { visibilityType, setVisibilityType };
}
