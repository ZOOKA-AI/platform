"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import { useEffect, useRef } from "react";
import { waitingApprovalIds } from "@/lib/chat/reply-recovery";
import type { ChatMessage } from "@/lib/types";

export interface UseAutoResumeParams {
  autoResume: boolean;
  initialMessages: ChatMessage[];
  resumeStream: UseChatHelpers<ChatMessage>["resumeStream"];
  watchApproval: (turnId: string, approvalIds: string[]) => void;
}

/** A reconnect is always a GET, never an implicit retry or an approval. */
export function useAutoResume({
  autoResume,
  initialMessages,
  resumeStream,
  watchApproval,
}: UseAutoResumeParams) {
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!autoResume) {
      return;
    }
    const last = initialMessages.at(-1);
    if (last?.role === "user") {
      if (started.current === last.id) {
        return;
      }
      started.current = last.id;
      resumeStream({ metadata: { turnId: last.id } });
    } else if (last?.role === "assistant") {
      // An approved operation can still be in flight. Its committed result
      // replaces this same assistant row. Never POST the approval again.
      const ids = waitingApprovalIds(last.parts);
      const turn = initialMessages.findLast(
        (message) => message.role === "user"
      );
      if (turn && ids.length) {
        watchApproval(turn.id, ids);
      }
    }
  }, [autoResume, initialMessages, resumeStream, watchApproval]);
}
