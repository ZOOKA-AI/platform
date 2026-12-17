import type { UseChatHelpers } from "@ai-sdk/react";
import { useSession } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import { alertKey, read, watch } from "@/lib/settings/preferences";
import type { ChatMessage } from "@/lib/types";
import { useScrollToBottom } from "./use-scroll-to-bottom";

export function useMessages({
  status,
}: {
  status: UseChatHelpers<ChatMessage>["status"];
}) {
  const {
    containerRef,
    endRef,
    isAtBottom,
    scrollToBottom,
    onViewportEnter,
    onViewportLeave,
  } = useScrollToBottom();

  const { data } = useSession();
  const id = data?.user?.id;
  const streaming = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previous = streaming.current;
    streaming.current = status === "streaming" ? id : undefined;
    if (
      !id ||
      previous !== id ||
      status !== "ready" ||
      !document.hidden ||
      read(alertKey(id)) !== "accepted"
    ) {
      return;
    }
    const original = document.title;
    const marked = `● ZOOKA · ${original}`;
    document.title = marked;
    const clear = () => {
      if (document.title === marked) {
        document.title = original;
      }
    };
    const stop = watch(() => {
      if (read(alertKey(id)) !== "accepted") {
        clear();
      }
    });
    document.addEventListener("visibilitychange", clear);
    return () => {
      stop();
      clear();
      document.removeEventListener("visibilitychange", clear);
    };
  }, [status, id]);

  const [hasSentMessage, setHasSentMessage] = useState(false);

  useEffect(() => {
    if (status === "submitted") {
      setHasSentMessage(true);
    }
  }, [status]);

  return {
    containerRef,
    endRef,
    isAtBottom,
    scrollToBottom,
    onViewportEnter,
    onViewportLeave,
    hasSentMessage,
  };
}
