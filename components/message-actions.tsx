import { Share2, Square, Volume2 } from "lucide-react";
import { memo, useRef } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { useCopyToClipboard } from "usehooks-ts";
import { useBilling } from "@/components/billing-provider";
import { speakText, stopSpeaking } from "@/hooks/use-voice-mode";
import type { Vote } from "@/lib/db/schema";
import type { ChatMessage } from "@/lib/types";
import { Action, Actions } from "./elements/actions";
import { CopyIcon, PencilEditIcon, ThumbDownIcon, ThumbUpIcon } from "./icons";

export function PureMessageActions({
  chatId,
  message,
  vote,
  isLoading,
  setMode,
}: {
  chatId: string;
  message: ChatMessage;
  vote: Vote | undefined;
  isLoading: boolean;
  setMode?: (mode: "view" | "edit") => void;
}) {
  const { mutate } = useSWRConfig();
  const { lang } = useBilling();
  const ar = lang === "ar";
  const copyLabel = ar ? "نسخ" : "Copy";
  const [_, copyToClipboard] = useCopyToClipboard();
  const shareInFlight = useRef(false);

  if (isLoading) {
    return null;
  }

  const textFromParts = message.parts
    ?.filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();

  const handleCopy = async () => {
    if (!textFromParts) {
      toast.error(ar ? "لا يوجد نص لنسخه." : "There is no text to copy.");
      return;
    }

    const copied = await copyToClipboard(textFromParts);
    if (copied) {
      toast.success(ar ? "تم النسخ." : "Copied to clipboard!");
    } else {
      toast.error(ar ? "تعذّر النسخ." : "Could not copy to clipboard.");
    }
  };

  // Share only the selected message text through the user's native chooser.
  // Do not create a public link or include other messages, attachments or metadata.
  const handleShare = async () => {
    if (!textFromParts || shareInFlight.current) {
      return;
    }
    if (
      typeof navigator === "undefined" ||
      typeof navigator.share !== "function"
    ) {
      toast.error(
        ar
          ? "المشاركة غير متاحة على هذا الجهاز؛ استخدم النسخ."
          : "Sharing is unavailable here; use Copy."
      );
      return;
    }
    shareInFlight.current = true;
    try {
      await navigator.share({ text: textFromParts });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        toast.error(ar ? "تعذّرت المشاركة." : "Could not share the message.");
      }
    } finally {
      shareInFlight.current = false;
    }
  };

  const handleRead = () => {
    if (!textFromParts) {
      return;
    }
    try {
      if (!speakText(textFromParts, lang)) {
        toast.error(
          ar ? "القراءة الصوتية غير متاحة." : "Read aloud is unavailable."
        );
      }
    } catch {
      toast.error(
        ar ? "تعذّرت القراءة الصوتية." : "Could not read the message aloud."
      );
    }
  };

  const shareAction = textFromParts && (
    <Action
      className="min-h-11 min-w-11"
      data-testid="message-share-text"
      onClick={handleShare}
      tooltip={ar ? "مشاركة نص الرسالة فقط" : "Share message text only"}
    >
      <Share2 aria-hidden="true" />
    </Action>
  );

  // Keep editing reachable by touch and keyboard, not just hover.
  if (message.role === "user") {
    return (
      <Actions className="flex-wrap justify-end">
        {setMode && (
          <Action
            className="min-h-11 min-w-11"
            data-testid="message-edit-button"
            onClick={() => setMode("edit")}
            tooltip={ar ? "تعديل" : "Edit"}
          >
            <PencilEditIcon />
          </Action>
        )}
        <Action
          className="min-h-11 min-w-11"
          onClick={handleCopy}
          tooltip={copyLabel}
        >
          <CopyIcon />
        </Action>
        {shareAction}
      </Actions>
    );
  }

  return (
    <Actions className="-ml-0.5 flex-wrap">
      <Action
        className="min-h-11 min-w-11"
        onClick={handleCopy}
        tooltip={copyLabel}
      >
        <CopyIcon />
      </Action>
      {shareAction}
      {textFromParts && (
        <>
          <Action
            className="min-h-11 min-w-11"
            data-testid="message-read-preview"
            onClick={handleRead}
            tooltip={
              ar
                ? "قراءة مختصرة للنص دون الأكواد"
                : "Read text preview (excludes code blocks)"
            }
          >
            <Volume2 aria-hidden="true" />
          </Action>
          <Action
            className="min-h-11 min-w-11"
            data-testid="message-stop-reading"
            onClick={stopSpeaking}
            tooltip={ar ? "إيقاف القراءة" : "Stop reading"}
          >
            <Square aria-hidden="true" />
          </Action>
        </>
      )}

      <Action
        className="min-h-11 min-w-11"
        data-testid="message-upvote"
        disabled={vote?.isUpvoted}
        onClick={() => {
          const upvote = fetch("/api/vote", {
            method: "PATCH",
            body: JSON.stringify({
              chatId,
              messageId: message.id,
              type: "up",
            }),
          }).then((response) => {
            if (!response.ok) {
              throw new Error("Vote request failed");
            }
            return response;
          });

          toast.promise(upvote, {
            loading: ar ? "جارٍ حفظ تقييمك…" : "Saving feedback…",
            success: () => {
              mutate<Vote[]>(
                `/api/vote?chatId=${chatId}`,
                (currentVotes) => {
                  if (!currentVotes) {
                    return [];
                  }

                  const votesWithoutCurrent = currentVotes.filter(
                    (currentVote) => currentVote.messageId !== message.id
                  );

                  return [
                    ...votesWithoutCurrent,
                    {
                      chatId,
                      messageId: message.id,
                      isUpvoted: true,
                    },
                  ];
                },
                { revalidate: false }
              );

              return ar ? "تم حفظ تقييمك." : "Feedback saved.";
            },
            error: ar ? "تعذّر حفظ تقييمك." : "Could not save feedback.",
          });
        }}
        tooltip={ar ? "إجابة مفيدة" : "Upvote Response"}
      >
        <ThumbUpIcon />
      </Action>

      <Action
        className="min-h-11 min-w-11"
        data-testid="message-downvote"
        disabled={vote && !vote.isUpvoted}
        onClick={() => {
          const downvote = fetch("/api/vote", {
            method: "PATCH",
            body: JSON.stringify({
              chatId,
              messageId: message.id,
              type: "down",
            }),
          }).then((response) => {
            if (!response.ok) {
              throw new Error("Vote request failed");
            }
            return response;
          });

          toast.promise(downvote, {
            loading: ar ? "جارٍ حفظ تقييمك…" : "Saving feedback…",
            success: () => {
              mutate<Vote[]>(
                `/api/vote?chatId=${chatId}`,
                (currentVotes) => {
                  if (!currentVotes) {
                    return [];
                  }

                  const votesWithoutCurrent = currentVotes.filter(
                    (currentVote) => currentVote.messageId !== message.id
                  );

                  return [
                    ...votesWithoutCurrent,
                    {
                      chatId,
                      messageId: message.id,
                      isUpvoted: false,
                    },
                  ];
                },
                { revalidate: false }
              );

              return ar ? "تم حفظ تقييمك." : "Feedback saved.";
            },
            error: ar ? "تعذّر حفظ تقييمك." : "Could not save feedback.",
          });
        }}
        tooltip={ar ? "إجابة غير مفيدة" : "Downvote Response"}
      >
        <ThumbDownIcon />
      </Action>
    </Actions>
  );
}

export const MessageActions = memo(PureMessageActions);
