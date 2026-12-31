import type { UseChatHelpers } from "@ai-sdk/react";
import { ArrowDownIcon } from "lucide-react";
import { Fragment } from "react";
import { useMessages } from "@/hooks/use-messages";
import { lastBrowserTask } from "@/lib/browser/task-view";
import type { Vote } from "@/lib/db/schema";
import type { ChatMessage } from "@/lib/types";
import { TaskBrowserPanel } from "./agent/task-browser-panel";
import { useDataStream } from "./data-stream-provider";
import { Greeting } from "./greeting";
import { PreviewMessage, ThinkingMessage } from "./message";
import { WorkAssistantOverview, WorkAssistantProgress } from "./work-assistant";

interface MessagesProps {
  addToolApprovalResponse: UseChatHelpers<ChatMessage>["addToolApprovalResponse"];
  chatId: string;
  status: UseChatHelpers<ChatMessage>["status"];
  responseStopped: boolean;
  votes: Vote[] | undefined;
  messages: ChatMessage[];
  setMessages: UseChatHelpers<ChatMessage>["setMessages"];
  regenerate: UseChatHelpers<ChatMessage>["regenerate"];
  isReadonly: boolean;
  isArtifactVisible: boolean;
  selectedModelId: string;
  isWorkAssistant: boolean;
  canUseAgentMode: boolean;
  agentModeEnabled: boolean;
  lang: "ar" | "en";
  onSelectWorkPrompt: (prompt: string) => void;
  onRetryDraft: (prompt: string) => void;
}

function PureMessages({
  addToolApprovalResponse,
  chatId,
  status,
  responseStopped,
  votes,
  messages,
  setMessages,
  regenerate,
  isReadonly,
  selectedModelId: _selectedModelId,
  isWorkAssistant,
  canUseAgentMode,
  agentModeEnabled,
  lang,
  onSelectWorkPrompt,
  onRetryDraft,
}: MessagesProps) {
  const {
    containerRef: messagesContainerRef,
    endRef: messagesEndRef,
    isAtBottom,
    scrollToBottom,
    hasSentMessage,
  } = useMessages({
    status,
  });

  useDataStream();
  const browser = isReadonly ? null : lastBrowserTask(messages);

  return (
    <div className="relative min-h-0 flex-1 bg-transparent">
      <div
        className="absolute inset-0 touch-pan-y overflow-y-auto bg-transparent"
        ref={messagesContainerRef}
      >
        <div className="mx-auto flex max-w-4xl min-w-0 flex-col gap-4 px-2 py-4 md:gap-6 md:px-4">
          {messages.length === 0 &&
            (isWorkAssistant ? (
              <WorkAssistantOverview
                agentModeEnabled={agentModeEnabled}
                canUseAgentMode={canUseAgentMode}
                lang={lang}
                onSelectPrompt={onSelectWorkPrompt}
              />
            ) : (
              <Greeting lang={lang} onSelectPrompt={onSelectWorkPrompt} />
            ))}

          {isWorkAssistant && messages.length > 0 && (
            <WorkAssistantProgress
              lang={lang}
              messages={messages}
              status={status}
              stopped={responseStopped}
            />
          )}

          {messages.map((message, index) => (
            <Fragment key={message.id}>
              <PreviewMessage
                addToolApprovalResponse={addToolApprovalResponse}
                chatId={chatId}
                isLatest={index === messages.length - 1}
                isLoading={
                  status === "streaming" && messages.length - 1 === index
                }
                isReadonly={isReadonly}
                lang={lang}
                message={message}
                onRetryDraft={
                  status === "ready" && !isReadonly ? onRetryDraft : undefined
                }
                regenerate={regenerate}
                requiresScrollPadding={
                  hasSentMessage && index === messages.length - 1
                }
                setMessages={setMessages}
                vote={
                  votes
                    ? votes.find((vote) => vote.messageId === message.id)
                    : undefined
                }
              />
              {browser?.messageId === message.id && (
                <TaskBrowserPanel
                  key={browser.sessionId}
                  lang={lang}
                  sessionId={browser.sessionId}
                  streaming={
                    status === "streaming" && index === messages.length - 1
                  }
                />
              )}
            </Fragment>
          ))}

          {status === "submitted" &&
            !messages.some((msg) =>
              msg.parts?.some(
                (part) => "state" in part && part.state === "approval-responded"
              )
            ) && <ThinkingMessage />}

          <div
            className="min-h-[24px] min-w-[24px] shrink-0"
            ref={messagesEndRef}
          />
        </div>
      </div>

      <button
        aria-label="Scroll to bottom"
        className={`bg-background hover:bg-muted absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full border p-2 shadow-lg transition-all ${
          isAtBottom
            ? "pointer-events-none scale-0 opacity-0"
            : "pointer-events-auto scale-100 opacity-100"
        }`}
        onClick={() => scrollToBottom("smooth")}
        type="button"
      >
        <ArrowDownIcon className="size-4" />
      </button>
    </div>
  );
}

export const Messages = PureMessages;
