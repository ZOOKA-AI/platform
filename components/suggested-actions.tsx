"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import { motion } from "framer-motion";
import { memo } from "react";
import type { Lang } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/types";
import { Suggestion } from "./elements/suggestion";
import type { VisibilityType } from "./visibility-selector";

type SuggestedActionsProps = {
  chatId: string;
  lang: Lang;
  sendMessage: UseChatHelpers<ChatMessage>["sendMessage"];
  selectedVisibilityType: VisibilityType;
};

const SUGGESTIONS_AR = [
  "اكتب لي رد احترافي على عميل يشتكي من تأخر الطلب",
  "لخّص آخر الإيميلات المهمة في بريدي واقترح الردود",
  "حضّر خطة محتوى لأسبوع لمنصات التواصل لشركتي",
  "حلّل ملف مبيعات الشهر وأعطني أهم 5 ملاحظات",
];

const SUGGESTIONS_EN = [
  "Draft a professional reply to a customer complaining about a late order",
  "Summarize my important recent emails and suggest replies",
  "Plan a week of social media content for my business",
  "Analyze this month's sales file and give me the top 5 insights",
];

function PureSuggestedActions({ chatId, lang, sendMessage }: SuggestedActionsProps) {
  const suggestedActions =
    lang === "en" ? SUGGESTIONS_EN : SUGGESTIONS_AR;

  return (
    <div
      aria-label={lang === "ar" ? "مهام سريعة" : "Quick tasks"}
      className="flex w-full min-w-0 gap-2 overflow-x-auto pb-1"
      data-testid="suggested-actions"
      role="group"
    >
      {suggestedActions.map((suggestedAction, index) => (
        <motion.div
          animate={{ opacity: 1, y: 0 }}
          className="shrink-0"
          exit={{ opacity: 0, y: 10 }}
          initial={{ opacity: 0, y: 10 }}
          key={suggestedAction}
          transition={{ delay: 0.04 * index }}
        >
          <Suggestion
            className="zk-neon-hover h-auto min-h-11 max-w-[min(72vw,18rem)] whitespace-normal rounded-xl border bg-card/80 px-3 py-2 text-start text-xs leading-relaxed backdrop-blur"
            onClick={(suggestion) => {
              window.history.pushState({}, "", `/chat/${chatId}`);
              sendMessage({
                role: "user",
                parts: [{ type: "text", text: suggestion }],
              });
            }}
            suggestion={suggestedAction}
            title={suggestedAction}
          >
            {suggestedAction}
          </Suggestion>
        </motion.div>
      ))}
    </div>
  );
}

export const SuggestedActions = memo(
  PureSuggestedActions,
  (prevProps, nextProps) => {
    if (prevProps.lang !== nextProps.lang) {
      return false;
    }
    if (prevProps.chatId !== nextProps.chatId) {
      return false;
    }
    if (prevProps.selectedVisibilityType !== nextProps.selectedVisibilityType) {
      return false;
    }

    return true;
  }
);
