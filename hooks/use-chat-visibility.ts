"use client";

import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import { unstable_serialize } from "swr/infinite";
import { updateChatVisibility } from "@/app/(chat)/actions";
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

  const setVisibilityType = async (visibility: VisibilityType) => {
    const historyKey = unstable_serialize(getChatHistoryPaginationKey);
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
  };
}
