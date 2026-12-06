"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import Link from "next/link";
import type { UIMessage } from "ai";
import equal from "fast-deep-equal";
import { AudioLines, Bot, CheckIcon, ChevronDown, CircleHelp, Volume2 } from "lucide-react";
import {
  type ChangeEvent,
  type Dispatch,
  memo,
  useMemo,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { useLocalStorage, useWindowSize } from "usehooks-ts";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import { useBilling } from "@/components/billing-provider";
import { LiveSessionConsole } from "@/components/live-session-console";
import { VoiceInputButton } from "@/components/voice-input-button";
import { speakText, useVoiceMode } from "@/hooks/use-voice-mode";
import { agentPresets, resolvePresetModelId } from "@/lib/ai/agent-presets";
import { useModelAvailability } from "./ai-elements/use-model-availability";
import {
  chatModels,
  DEFAULT_CHAT_MODEL,
  modelSupportsTools,
  modelsByProvider,
  paidModelIds,
} from "@/lib/ai/models";
import {
  MAX_CHAT_TEXT_LENGTH,
  chatTextCounterState,
  chatTextLimitMessage,
} from "@/lib/chat-input-limit";
import { AGENT_DRAFT_KEY, parseAgentDraft } from "@/lib/studio-media";
import type { Attachment, ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  PromptInput,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
  PromptInputTools,
} from "./elements/prompt-input";
import { ArrowUpIcon, PaperclipIcon, StopIcon } from "./icons";
import { PreviewAttachment } from "./preview-attachment";
import { SuggestedActions } from "./suggested-actions";
import { Button } from "./ui/button";
import type { VisibilityType } from "./visibility-selector";

function setCookie(name: string, value: string) {
  const maxAge = 60 * 60 * 24 * 365; // 1 year
  // biome-ignore lint/suspicious/noDocumentCookie: needed for client-side cookie setting
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}`;
}

function PureMultimodalInput({
  chatId,
  input,
  setInput,
  status,
  stop,
  attachments,
  setAttachments,
  messages,
  setMessages,
  sendMessage,
  className,
  selectedVisibilityType,
  selectedModelId,
  onModelChange,
  agentMode,
  onAgentModeChange,
  onRetry,
}: {
  chatId: string;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  status: UseChatHelpers<ChatMessage>["status"];
  stop: () => void;
  attachments: Attachment[];
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  messages: UIMessage[];
  setMessages: UseChatHelpers<ChatMessage>["setMessages"];
  sendMessage: UseChatHelpers<ChatMessage>["sendMessage"];
  className?: string;
  selectedVisibilityType: VisibilityType;
  selectedModelId: string;
  onModelChange?: (modelId: string) => void;
  agentMode: boolean;
  onAgentModeChange: (enabled: boolean) => void;
  onRetry: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const availability = useModelAvailability();
  const { width } = useWindowSize();
  const { canUseAgentMode, hasAgentPlan, agentRunsRemaining, lang, isGuest } =
    useBilling();
  const { voiceMode, toggleVoiceMode } = useVoiceMode();

  const agentModeAllowed =
    canUseAgentMode && modelSupportsTools(selectedModelId);
  let agentModeUnavailableMessage: string;
  if (!modelSupportsTools(selectedModelId)) {
    agentModeUnavailableMessage =
      lang === "ar"
        ? "اختر نموذجاً يدعم الأدوات لاستخدام وضع الوكيل."
        : "Choose a tool-capable model to use Agent mode.";
  } else if (hasAgentPlan) {
    agentModeUnavailableMessage =
      lang === "ar"
        ? "تم بلوغ الحد الشهري لتشغيلات الوكيل. راجع الباقة والاستخدام."
        : "Monthly agent run limit reached. See Plan and usage.";
  } else {
    agentModeUnavailableMessage =
      lang === "ar"
        ? "يتطلب وضع الوكيل خطة Pro أو Business."
        : "Agent mode requires a Pro or Business plan.";
  }
  let agentModeTooltip = agentModeUnavailableMessage;
  if (agentModeAllowed) {
    agentModeTooltip =
      lang === "ar"
        ? `متبقي ${agentRunsRemaining.toLocaleString(lang)} من تشغيلات الوكيل هذا الشهر.`
        : `${agentRunsRemaining.toLocaleString(lang)} agent runs remaining this month.`;
  }

  const hasAutoFocused = useRef(false);
  useEffect(() => {
    if (!hasAutoFocused.current && width) {
      const timer = setTimeout(() => {
        textareaRef.current?.focus();
        hasAutoFocused.current = true;
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [width]);

  const resetHeight = useCallback(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "44px";
    }
  }, []);

  const [localStorageInput, setLocalStorageInput] = useLocalStorage(
    "input",
    "",
  );

  useEffect(() => {
    if (textareaRef.current) {
      const domValue = textareaRef.current.value;
      // Prefer DOM value over localStorage to handle hydration
      let finalValue = domValue || localStorageInput || "";
      if (!isGuest && !finalValue && messages.length === 0) {
        try {
          const draft = parseAgentDraft(
            sessionStorage.getItem(AGENT_DRAFT_KEY),
          );
          if (draft) {
            finalValue = draft;
            sessionStorage.removeItem(AGENT_DRAFT_KEY);
          }
        } catch {
          /* Keep the normal composer when storage is unavailable. */
        }
      }
      setInput(finalValue);
    }
    // Only run once after hydration
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStorageInput, setInput, isGuest, messages.length]);

  useEffect(() => {
    setLocalStorageInput(input);
  }, [input, setLocalStorageInput]);

  const handleInput = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(event.target.value);
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadQueue, setUploadQueue] = useState<string[]>([]);

  const submitForm = useCallback(() => {
    if (input.length > MAX_CHAT_TEXT_LENGTH) {
      toast.error(chatTextLimitMessage(lang));
      return;
    }
    const workMode =
      new URLSearchParams(window.location.search).get("mode") === "work"
        ? "?mode=work"
        : "";
    window.history.pushState({}, "", `/chat/${chatId}${workMode}`);

    sendMessage({
      role: "user",
      parts: [
        ...attachments.map((attachment) => ({
          type: "file" as const,
          url: attachment.url,
          name: attachment.name,
          mediaType: attachment.contentType,
        })),
        ...(input.trim() ? [{ type: "text" as const, text: input }] : []),
      ],
    });

    setAttachments([]);
    setLocalStorageInput("");
    resetHeight();
    setInput("");

    if (width && width > 768) {
      textareaRef.current?.focus();
    }
  }, [
    input,
    lang,
    setInput,
    attachments,
    sendMessage,
    setAttachments,
    setLocalStorageInput,
    width,
    chatId,
    resetHeight,
  ]);

  const submitText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      sendMessage({
        role: "user",
        parts: [{ type: "text", text: trimmed }],
      });
      setAttachments([]);
      setLocalStorageInput("");
      resetHeight();
      setInput("");
    },
    [sendMessage, setAttachments, setLocalStorageInput, resetHeight, setInput],
  );

  const handleVoiceTranscript = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      if (voiceMode && status !== "streaming" && status !== "submitted" && trimmed.length <= MAX_CHAT_TEXT_LENGTH) {
        submitText(trimmed);
        return;
      }
      setInput((previous) =>
        previous.trim() ? `${previous.trim()} ${trimmed}` : trimmed,
      );
      if (width && width > 768) {
        textareaRef.current?.focus();
      }
    },
    [voiceMode, status, submitText, setInput, width],
  );

  const lastReplyText = useMemo(() => {
    const lastAssistant = [...messages]
      .reverse()
      .find((message) => message.role === "assistant");
    if (!lastAssistant?.parts) {
      return "";
    }
    return (lastAssistant.parts as { type: string; text?: string }[])
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text as string)
      .join(" ")
      .trim();
  }, [messages]);

  const handleSpeakLastReply = useCallback(() => {
    if (!lastReplyText) {
      toast.error(
        lang === "ar" ? "مفيش رد أقرأه لسه." : "There is no reply to read yet.",
      );
      return;
    }
    const started = speakText(lastReplyText, lang);
    if (!started) {
      toast.error(
        lang === "ar"
          ? "المتصفح لا يدعم القراءة الصوتية."
          : "This browser cannot read text aloud.",
      );
    }
  }, [lang, lastReplyText]);

  const uploadFile = useCallback(async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch("/api/files/upload", {
        method: "POST",
        body: formData,
      });

      if (response.ok) {
        const data = await response.json();
        const { url, pathname, contentType } = data;

        return {
          url,
          name: pathname,
          contentType,
        };
      }
      const { error } = await response.json();
      toast.error(error);
    } catch (_error) {
      toast.error("Failed to upload file, please try again!");
    }
  }, []);

  const handleFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files || []);

      setUploadQueue(files.map((file) => file.name));

      try {
        const uploadPromises = files.map((file) => uploadFile(file));
        const uploadedAttachments = await Promise.all(uploadPromises);
        const successfullyUploadedAttachments = uploadedAttachments.filter(
          (attachment) => attachment !== undefined,
        );

        setAttachments((currentAttachments) => [
          ...currentAttachments,
          ...successfullyUploadedAttachments,
        ]);
      } catch (error) {
        console.error("Error uploading files!", error);
      } finally {
        setUploadQueue([]);
      }
    },
    [setAttachments, uploadFile],
  );

  const handlePaste = useCallback(
    async (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) {
        return;
      }

      const imageItems = Array.from(items).filter((item) =>
        item.type.startsWith("image/"),
      );

      if (imageItems.length === 0) {
        return;
      }

      // Prevent default paste behavior for images
      event.preventDefault();

      setUploadQueue((prev) => [...prev, "Pasted image"]);

      try {
        const uploadPromises = imageItems
          .map((item) => item.getAsFile())
          .filter((file): file is File => file !== null)
          .map((file) => uploadFile(file));

        const uploadedAttachments = await Promise.all(uploadPromises);
        const successfullyUploadedAttachments = uploadedAttachments.filter(
          (attachment) =>
            attachment !== undefined &&
            attachment.url !== undefined &&
            attachment.contentType !== undefined,
        );

        setAttachments((curr) => [
          ...curr,
          ...(successfullyUploadedAttachments as Attachment[]),
        ]);
      } catch (error) {
        console.error("Error uploading pasted images:", error);
        toast.error("Failed to upload pasted image(s)");
      } finally {
        setUploadQueue([]);
      }
    },
    [setAttachments, uploadFile],
  );

  // Add paste event listener to textarea
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }

    textarea.addEventListener("paste", handlePaste);
    return () => textarea.removeEventListener("paste", handlePaste);
  }, [handlePaste]);

  const isArabic = lang === "ar";
  const presetActions = agentMode && availability.ready && messages.length === 0
    ? agentPresets.flatMap((preset) => {
        const modelId = resolvePresetModelId(preset, availability.unavailable);
        return modelId ? [{ preset, modelId }] : [];
      })
    : [];

  return (
    <div className={cn("relative flex w-full min-w-0 flex-col gap-2", className)}>
      {messages.length === 0 &&
        !agentMode &&
        attachments.length === 0 &&
        uploadQueue.length === 0 && (
          <SuggestedActions
            chatId={chatId}
            lang={lang}
            selectedVisibilityType={selectedVisibilityType}
            sendMessage={sendMessage}
          />
        )}

      {presetActions.length > 0 && (
        <section className="min-w-0" data-testid="agent-presets" aria-label={isArabic ? "مهام الوكيل الجاهزة" : "Agent task templates"}>
          <h2 className="mb-1 px-1 text-xs font-medium text-muted-foreground">
            {isArabic ? "مهام الوكيل الجاهزة" : "Agent task templates"}
          </h2>
          <ul className="flex min-w-0 gap-2 overflow-x-auto pb-1">
            {presetActions.map(({ preset, modelId }) => (
              <li className="shrink-0" key={preset.id}>
                <Button
                  className="min-h-11 rounded-xl bg-card/80 px-3 text-xs"
                  data-testid={`agent-preset-${preset.id}`}
                  onClick={() => {
                    onModelChange?.(modelId);
                    setInput(preset.prompt[lang]);
                    textareaRef.current?.focus();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {preset.label[lang]}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="relative flex min-w-0 items-center gap-1" data-testid="composer-mode-controls">
        <div
          aria-label={isArabic ? "النموذج ووضع الوكيل" : "Model and Agent mode"}
          className="flex min-w-0 items-center gap-1 rounded-full border border-border/70 bg-card/85 p-0.5 shadow-xs"
          role="group"
        >
          <ModelSelectorCompact
            availability={availability}
            canUseAgentMode={canUseAgentMode}
            isArabic={isArabic}
            onModelChange={onModelChange}
            selectedModelId={selectedModelId}
          />
          <Button
            aria-label={isArabic ? "الوكيل" : "Agent"}
            aria-pressed={agentMode}
            className={cn(
              "min-h-11 shrink-0 gap-1.5 rounded-full px-3 text-xs font-semibold",
              !agentMode && "text-muted-foreground hover:text-foreground"
            )}
            data-testid="agent-mode-toggle"
            disabled={!agentModeAllowed}
            onClick={() => onAgentModeChange(!agentMode)}
            title={agentModeTooltip}
            type="button"
            variant={agentMode ? "default" : "ghost"}
          >
            <Bot aria-hidden="true" className="size-4" />
            {isArabic ? "الوكيل" : "Agent"}
          </Button>
        </div>
        <details>
          <summary
            aria-label={isArabic ? "معلومات وضع الوكيل" : "About Agent mode"}
            className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full text-muted-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
          >
            <CircleHelp aria-hidden="true" className="size-4" />
          </summary>
          <div className="absolute inset-x-0 bottom-full z-10 mb-2 max-w-sm space-y-2 rounded-xl border bg-popover p-3 text-xs leading-relaxed text-popover-foreground shadow-lg">
            {agentModeAllowed ? (
              <p data-testid={agentMode ? "agent-mode-usage" : "agent-mode-hint"}>
                {agentMode ? agentModeTooltip : isArabic
                  ? "فعّل الوكيل لاستخدام الأدوات المتاحة لمساحة عملك."
                  : "Turn on Agent to use your workspace tools."}
              </p>
            ) : (
              <p>{agentModeUnavailableMessage}</p>
            )}
            {!(canUseAgentMode || hasAgentPlan) && (
              <Link className="inline-flex min-h-11 items-center underline underline-offset-2" href="/pricing">
                {isArabic ? "عرض باقات الوكيل" : "View Agent plans"}
              </Link>
            )}
          </div>
        </details>
      </div>

      <input
        accept="image/png,image/jpeg"
        className="pointer-events-none fixed -top-4 -left-4 size-0.5 opacity-0"
        multiple
        onChange={handleFileChange}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      <PromptInput
        className="zk-composer rounded-2xl border border-border/70 bg-card/95 p-1.5 backdrop-blur-md transition-[border-color,box-shadow] duration-300 ease-out sm:px-2"
        data-testid="chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (!input.trim() && attachments.length === 0) {
            return;
          }
          if (status === "submitted" || status === "streaming") {
            toast.error(isArabic ? "انتظر حتى يكتمل الرد." : "Wait for the current response to finish.");
          } else {
            submitForm();
          }
        }}
      >
        {(attachments.length > 0 || uploadQueue.length > 0) && (
          <div
            className="flex flex-row items-end gap-2 overflow-x-scroll"
            data-testid="attachments-preview"
          >
            {attachments.map((attachment) => (
              <PreviewAttachment
                attachment={attachment}
                key={attachment.url}
                onRemove={() => {
                  setAttachments((currentAttachments) =>
                    currentAttachments.filter((a) => a.url !== attachment.url),
                  );
                  if (fileInputRef.current) {
                    fileInputRef.current.value = "";
                  }
                }}
              />
            ))}

            {uploadQueue.map((filename) => (
              <PreviewAttachment
                attachment={{
                  url: "",
                  name: filename,
                  contentType: "",
                }}
                isUploading={true}
                key={filename}
              />
            ))}
          </div>
        )}
        {status === "error" && (
          <div
            className="flex items-center justify-between gap-3 px-2 text-sm text-destructive"
            role="alert"
          >
            <span>
              {lang === "ar"
                ? "انقطع الرد. يمكنك إعادة المحاولة؛ سيبقى النص المكتمل."
                : "Response interrupted. Retry while keeping completed text."}
            </span>
            <Button
              className="shrink-0"
              data-testid="retry-response"
              onClick={onRetry}
              type="button"
              variant="outline"
            >
              {lang === "ar" ? "إعادة المحاولة" : "Retry"}
            </Button>
          </div>
        )}
        <div className="flex flex-row items-start gap-1 sm:gap-2">
          <PromptInputTextarea
            aria-label={isArabic ? "اكتب رسالة" : "Write a message"}
            className="min-h-11 min-w-0 grow resize-none border-0! border-none! bg-transparent p-2 text-base font-medium leading-relaxed text-foreground outline-none ring-0 [-ms-overflow-style:none] [scrollbar-width:none] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 [&::-webkit-scrollbar]:hidden"
            data-testid="multimodal-input"
            maxHeight={200}
            minHeight={40}
            onChange={handleInput}
            placeholder={
              agentMode
                ? lang === "ar"
                  ? "اكتب المهمة للوكيل…"
                  : "Describe the task for the Agent…"
                : lang === "ar"
                  ? "اكتب رسالتك…"
                  : "Send a message…"
            }
            ref={textareaRef}
            rows={1}
            value={input}
          />
          {chatTextCounterState(input.length) !== "hidden" ? (
            <div
              aria-live="polite"
              className={cn(
                "px-2 pb-1 text-end text-xs tabular-nums",
                chatTextCounterState(input.length) === "over"
                  ? "font-semibold text-destructive"
                  : chatTextCounterState(input.length) === "warning"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground"
              )}
              data-testid="chat-char-counter"
            >
              {input.length.toLocaleString(lang === "ar" ? "ar-EG" : "en-US")} /{" "}
              {MAX_CHAT_TEXT_LENGTH.toLocaleString(lang === "ar" ? "ar-EG" : "en-US")}
              {chatTextCounterState(input.length) === "over"
                ? lang === "ar"
                  ? " — قسّم الرسالة"
                  : " — split the message"
                : null}
            </div>
          ) : null}
        </div>
        <PromptInputToolbar className="min-w-0 items-end gap-1 p-0">
          <PromptInputTools className="min-w-0 flex-1 flex-wrap gap-0 [&_button]:min-h-11 [&_button]:min-w-11">
            {/* Classic voice row: tap the mic to dictate (tap again to stop
                and the text lands in the box), tap the speaker to hear the
                last reply, and the wave toggles hands-free voice chat. The
                microphone is only requested when the mic is tapped. */}
            <VoiceInputButton
              disabled={uploadQueue.length > 0}
              lang={lang}
              onTranscript={handleVoiceTranscript}
            />
            <Button
              aria-label={
                lang === "ar" ? "اسمع آخر رد" : "Listen to the last reply"
              }
              className="size-8 rounded-full p-0"
              data-testid="speak-reply-button"
              disabled={!lastReplyText}
              onClick={handleSpeakLastReply}
              title={
                lang === "ar"
                  ? "اقرأ لي آخر رد بصوت عالٍ"
                  : "Read the last reply aloud"
              }
              type="button"
              variant="ghost"
            >
              <Volume2 className="size-4" />
            </Button>
            <Button
              aria-label={lang === "ar" ? "محادثة صوتية" : "Voice chat"}
              aria-pressed={voiceMode}
              className="size-8 rounded-full p-0"
              data-testid="voice-mode-toggle"
              onClick={() => {
                if (!voiceMode) {
                  // This click is the gesture that unlocks audio playback.
                  speakText(
                    lang === "ar"
                      ? "الوضع الصوتي مفعّل. تكلّم وسأرد عليك بصوت عالٍ."
                      : "Voice mode is on. Speak and I will answer out loud.",
                    lang,
                  );
                }
                toggleVoiceMode();
              }}
              title={
                lang === "ar"
                  ? "المحادثة الصوتية: إرسال تلقائي بعد التسجيل وقراءة الرد بصوت عالٍ"
                  : "Voice chat: auto-send recordings and read replies aloud"
              }
              type="button"
              variant={voiceMode ? "default" : "ghost"}
            >
              <AudioLines className="size-4" />
            </Button>
            <AttachmentsButton
              fileInputRef={fileInputRef}
              isArabic={isArabic}
              selectedModelId={selectedModelId}
              status={status}
            />
            <LiveSessionConsole lang={lang} slug={chatId} />
          </PromptInputTools>

          <div
            className="flex shrink-0 items-center self-end"
            data-testid="composer-submit-slot"
          >
            {status === "submitted" ? (
              <StopButton setMessages={setMessages} stop={stop} />
            ) : (
              <PromptInputSubmit
                aria-label={lang === "ar" ? "إرسال الرسالة" : "Send message"}
                className="size-11 shrink-0 rounded-full bg-primary text-primary-foreground shadow-md shadow-primary/30 transition-colors hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
                data-testid="send-button"
                disabled={!input.trim() || uploadQueue.length > 0}
                status={status}
              >
                <ArrowUpIcon size={16} />
              </PromptInputSubmit>
            )}
          </div>
        </PromptInputToolbar>
      </PromptInput>
      {agentMode && (status === "submitted" || status === "streaming") && (
        <output
          aria-live="polite"
          className="px-2 text-xs text-muted-foreground"
          data-testid="agent-work-progress"
        >
          {status === "submitted"
            ? isArabic ? "يبدأ الوكيل العمل على المهمة…" : "The Agent is starting the task…"
            : isArabic ? "الوكيل يعمل على المهمة…" : "The Agent is working on the task…"}
        </output>
      )}
    </div>
  );
}

export const MultimodalInput = memo(
  PureMultimodalInput,
  (prevProps, nextProps) => {
    if (prevProps.input !== nextProps.input) {
      return false;
    }
    if (prevProps.status !== nextProps.status) {
      return false;
    }
    if (!equal(prevProps.attachments, nextProps.attachments)) {
      return false;
    }
    if (prevProps.selectedVisibilityType !== nextProps.selectedVisibilityType) {
      return false;
    }
    if (prevProps.selectedModelId !== nextProps.selectedModelId) {
      return false;
    }
    if (prevProps.agentMode !== nextProps.agentMode) {
      return false;
    }
    if (prevProps.status !== nextProps.status) {
      return false;
    }
    if (prevProps.messages !== nextProps.messages) {
      return false;
    }

    return true;
  },
);

function PureAttachmentsButton({
  fileInputRef,
  isArabic,
  status,
  selectedModelId,
}: {
  fileInputRef: React.MutableRefObject<HTMLInputElement | null>;
  isArabic: boolean;
  status: UseChatHelpers<ChatMessage>["status"];
  selectedModelId: string;
}) {
  const isReasoningModel =
    selectedModelId.includes("reasoning") || selectedModelId.includes("think");

  return (
    <Button
      className="size-8 rounded-full p-0 transition-colors hover:bg-accent"
      aria-label={isArabic ? "أرفق صورة" : "Attach image"}
      data-testid="attachments-button"
      title="PNG · JPEG"
      disabled={status !== "ready" || isReasoningModel}
      onClick={(event) => {
        event.preventDefault();
        fileInputRef.current?.click();
      }}
      type="button"
      variant="ghost"
    >
      <PaperclipIcon size={14} style={{ width: 14, height: 14 }} />
    </Button>
  );
}

const AttachmentsButton = memo(PureAttachmentsButton);

/**
 * Why a model cannot be picked right now, in one short phrase.
 *
 * The picker used to filter unavailable models out silently, so the owner saw a list that looked
 * complete while seven ids were missing, and asked why there was no way to choose a model. Every
 * model is listed now, and an unavailable one says why.
 */
function modelBlockedReason(
  modelId: string,
  unavailable: ReadonlySet<string>,
  canUseAgentMode: boolean,
  isArabic: boolean
): string | null {
  if (unavailable.has(modelId)) {
    return isArabic
      ? "البوابة لا تسمح بهذا النموذج"
      : "Currently unavailable";
  }
  if (!canUseAgentMode && paidModelIds.has(modelId)) {
    return isArabic ? "يحتاج خطة مدفوعة" : "Requires a paid plan";
  }
  return null;
}

function PureModelSelectorCompact({
  availability,
  canUseAgentMode,
  isArabic,
  selectedModelId,
  onModelChange,
}: {
  availability: ReturnType<typeof useModelAvailability>;
  canUseAgentMode: boolean;
  isArabic: boolean;
  selectedModelId: string;
  onModelChange?: (modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { unavailable, fallbackId } = availability;
  const searchLabel = isArabic ? "ابحث عن نموذج…" : "Search models...";
  const language = isArabic ? "ar" : "en";

  const blockedCount = chatModels.filter((model) =>
    modelBlockedReason(model.id, unavailable, canUseAgentMode, isArabic)
  ).length;
  const routingOption = ROUTING_OPTIONS.find((option) => option.id === selectedModelId);
  const selectedModel = routingOption
    ? { id: routingOption.id, name: routingOption.name[language] }
    : (chatModels.find((m) => m.id === selectedModelId) ??
      chatModels.find((m) => m.id === DEFAULT_CHAT_MODEL) ??
      chatModels[0]);
  // A remembered pick the gateway no longer serves is answered by the fallback model: name that one
  // on the button instead of the model that is not actually running (production: "Claude Haiku 4.5"
  // shown while gpt-4.1-mini answered every reply).
  const substitute =
    !routingOption && unavailable.has(selectedModel.id) && fallbackId
      ? chatModels.find((m) => m.id === fallbackId) ?? null
      : null;
  const shownModel = substitute ?? selectedModel;
  const [provider] = routingOption ? [undefined] : shownModel.id.split("/");

  // Provider display names
  const providerNames: Record<string, string> = {
    anthropic: "Anthropic",
    openai: "OpenAI",
    google: "Google",
    xai: "xAI",
    reasoning: isArabic ? "الاستدلال" : "Reasoning",
  };

  return (
    <ModelSelector onOpenChange={setOpen} open={open}>
      <ModelSelectorTrigger asChild>
        <Button
          aria-label={`${isArabic ? "اختر النموذج" : "Choose model"}: ${shownModel.name}`}
          className="min-h-11 min-w-0 max-w-[min(54vw,16rem)] justify-between gap-2 rounded-full px-3 text-xs"
          data-testid="composer-model-selector"
          type="button"
          variant="ghost"
        >
          {provider && <ModelSelectorLogo provider={provider} />}
          <ModelSelectorName
            className="min-w-0 truncate"
            data-testid={substitute ? "model-substituted" : undefined}
            title={substitute ? (isArabic
              ? `${selectedModel.name} غير متاح حاليًا، سيجيب ${substitute.name}`
              : `${selectedModel.name} is unavailable. ${substitute.name} will respond.`) : undefined}
          >
            {shownModel.name}
          </ModelSelectorName>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </ModelSelectorTrigger>
      <ModelSelectorContent dir={isArabic ? "rtl" : "ltr"} title={isArabic ? "اختيار النموذج" : "Choose model"}>
        <ModelSelectorInput aria-label={searchLabel} placeholder={searchLabel} />
        <ModelSelectorList>
          <ModelSelectorGroup heading={isArabic ? "التوجيه التلقائي" : "Automatic routing"}>
            {ROUTING_OPTIONS.map((option) => (
              <ModelSelectorItem
                data-testid={`routing-${option.id.slice(6)}`}
                key={option.id}
                onSelect={() => {
                  onModelChange?.(option.id);
                  setCookie("chat-model", option.id);
                  setOpen(false);
                }}
                value={`${option.id} ${option.name[language]}`}
              >
                <ModelSelectorName title={option.description[language]}>{option.name[language]}</ModelSelectorName>
                {option.id === selectedModel.id && <CheckIcon className="ms-auto size-4" />}
              </ModelSelectorItem>
            ))}
          </ModelSelectorGroup>
          <ModelSelectorGroup heading={isArabic ? "النماذج" : "Models"}>
            <p
              className="text-muted-foreground px-2 pb-1 text-xs"
              data-testid="model-availability-summary"
            >
              {isArabic
                ? `${chatModels.length - blockedCount} متاح · ${blockedCount} غير متاح`
                : `${chatModels.length - blockedCount} available · ${blockedCount} unavailable`}
            </p>
          </ModelSelectorGroup>
          {Object.entries(modelsByProvider).map(
            ([providerKey, providerModels]) => (
              <ModelSelectorGroup
                heading={providerNames[providerKey] ?? providerKey}
                key={providerKey}
              >
                {providerModels.map((model) => {
                  const logoProvider = model.id.split("/")[0];
                  const blocked = modelBlockedReason(model.id, unavailable, canUseAgentMode, isArabic);
                  if (blocked) {
                    return (
                      <ModelSelectorItem
                        aria-disabled="true"
                        data-testid={`model-blocked-${model.id}`}
                        disabled
                        key={model.id}
                        value={`blocked ${model.id} ${model.name}`}
                      >
                        <ModelSelectorLogo provider={logoProvider} />
                        <ModelSelectorName>{model.name}</ModelSelectorName>
                        <span className="ms-auto text-[11px] text-muted-foreground">
                          {blocked}
                        </span>
                      </ModelSelectorItem>
                    );
                  }
                  return (
                    <ModelSelectorItem
                      key={model.id}
                      onSelect={() => {
                        onModelChange?.(model.id);
                        setCookie("chat-model", model.id);
                        setOpen(false);
                      }}
                      value={model.id}
                    >
                      <ModelSelectorLogo provider={logoProvider} />
                      <ModelSelectorName>{model.name}</ModelSelectorName>
                      {model.id === selectedModel.id && (
                        <CheckIcon className="ms-auto size-4" />
                      )}
                    </ModelSelectorItem>
                  );
                })}
              </ModelSelectorGroup>
            ),
          )}
        </ModelSelectorList>
      </ModelSelectorContent>
    </ModelSelector>
  );
}

const ModelSelectorCompact = memo(PureModelSelectorCompact);

/** Routing modes: the server picks the model; the run report shows which one and why. */
const ROUTING_OPTIONS = [
  {
    id: "route:auto",
    name: { ar: "تلقائي", en: "Automatic" },
    description: { ar: "اختيار النموذج حسب نوع المهمة وصعوبتها وتكلفتها", en: "Choose based on the task, complexity, and cost" },
  },
  { id: "route:fast", name: { ar: "سريع", en: "Fast" }, description: { ar: "أولوية السرعة", en: "Prioritize speed" } },
  { id: "route:balanced", name: { ar: "متوازن", en: "Balanced" }, description: { ar: "توازن الجودة والتكلفة", en: "Balance quality and cost" } },
  { id: "route:powerful", name: { ar: "قوي", en: "Powerful" }, description: { ar: "أولوية جودة النتيجة ضمن خطتك", en: "Prioritize quality within your plan" } },
  { id: "route:economy", name: { ar: "اقتصادي", en: "Economy" }, description: { ar: "أقل تكلفة مناسبة للمهمة", en: "Choose a lower-cost option for the task" } },
] as const;

function PureStopButton({
  stop,
  setMessages,
}: {
  stop: () => void;
  setMessages: UseChatHelpers<ChatMessage>["setMessages"];
}) {
  return (
    <Button
      className="size-11 rounded-full bg-foreground p-1 text-background transition-colors duration-200 hover:bg-foreground/90 disabled:bg-muted disabled:text-muted-foreground"
      data-testid="stop-button"
      onClick={(event) => {
        event.preventDefault();
        stop();
        setMessages((messages) => messages);
      }}
    >
      <StopIcon size={14} />
    </Button>
  );
}

const StopButton = memo(PureStopButton);
