"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import Link from "next/link";
import type { UIMessage } from "ai";
import equal from "fast-deep-equal";
import { AudioLines, Bot, CheckIcon, ChevronDown, Sparkles, Volume2 } from "lucide-react";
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
import { RealtimeVoiceControl } from "@/components/realtime-voice-control";
import { VoiceInputButton } from "@/components/voice-input-button";
import { speakText, useVoiceMode } from "@/hooks/use-voice-mode";
import { agentPresets, resolvePresetModelId } from "@/lib/ai/agent-presets";
import { useModelAvailability } from "./ai-elements/use-model-availability";
import {
  chatModels,
  DEFAULT_CHAT_MODEL,
  modelSupportsTools,
  modelsByProvider,
  normalizeModelId,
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
import styles from "./multimodal-input.module.css";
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
  const presetsRef = useRef<HTMLDetailsElement>(null);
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
      isGuest
        ? lang === "ar"
          ? "سجّل الدخول لربط الخدمات وقراءة بياناتها مجانًا. تنفيذ الوكيل يحتاج خطة مدفوعة."
          : "Sign in to connect services and read their data for free. Agent actions require a paid plan."
        : lang === "ar"
          ? "المحادثة تقرأ بيانات موصلاتك مجانًا. التنفيذ يحتاج وضع الوكيل بخطة مدفوعة."
          : "Chat can read connector data on Free. Actions require paid Agent mode.";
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
      textareaRef.current.style.height = "auto";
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

  return (
    <div className={cn(styles.root, "relative flex w-full min-w-0 flex-col gap-2", className)}>
      {messages.length === 0 &&
        !agentMode &&
        attachments.length === 0 &&
        uploadQueue.length === 0 && (
          <SuggestedActions
            chatId={chatId}
            selectedVisibilityType={selectedVisibilityType}
            sendMessage={sendMessage}
          />
        )}

      <input
        accept="image/png,image/jpeg"
        className="pointer-events-none fixed -top-4 -left-4 size-0.5 opacity-0"
        multiple
        onChange={handleFileChange}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      {agentMode && availability.ready && messages.length === 0 && (
        <details
          className={styles.templates}
          data-testid="agent-presets"
          ref={presetsRef}
        >
          <summary className={styles.templateToggle}>
            <Sparkles aria-hidden="true" className="size-3.5 text-primary" />
            <span>{lang === "ar" ? "مهام جاهزة" : "Task templates"}</span>
            <ChevronDown aria-hidden="true" className={styles.templateChevron} />
          </summary>
          <fieldset
            aria-label={lang === "ar" ? "مهام الوكيل الجاهزة" : "Agent task templates"}
            className={styles.templateList}
          >
            {agentPresets.map((preset) => {
              const presetModelId = resolvePresetModelId(preset, availability.unavailable);
              if (!presetModelId) return null;
              return (
                <Button
                  className="h-auto min-h-10 min-w-0 rounded-xl whitespace-normal text-start text-xs"
                  data-testid={`agent-preset-${preset.id}`}
                  key={preset.id}
                  onClick={() => {
                    onModelChange?.(presetModelId);
                    setInput(preset.prompt[lang]);
                    if (presetsRef.current) presetsRef.current.open = false;
                    textareaRef.current?.focus();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {preset.label[lang]}
                </Button>
              );
            })}
          </fieldset>
        </details>
      )}

      <PromptInput
        className="rounded-3xl border border-border/70 bg-background/95 p-2.5 shadow-sm transition-[border-color,box-shadow] duration-200 focus-within:border-primary/50 focus-within:shadow-md sm:p-3"
        data-testid="message-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (!input.trim() && attachments.length === 0) {
            return;
          }
          if (status === "submitted" || status === "streaming") {
            toast.error("Please wait for the model to finish its response!");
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
        <div className="min-w-0">
          <PromptInputTextarea
            className="min-w-0 resize-none border-0! border-none! bg-transparent px-2 py-3 text-base leading-relaxed text-foreground outline-none ring-0 placeholder:text-muted-foreground/80 focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 md:text-base"
            data-testid="multimodal-input"
            maxHeight={224}
            minHeight={52}
            style={{ maxHeight: "min(224px, 32dvh)" }}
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
        <PromptInputToolbar className={styles.toolbar}>
          <div className={styles.mode}>
            <Button
              aria-label={lang === "ar" ? "الوكيل" : "Agent"}
              aria-pressed={agentMode}
              className={cn(
                "h-10 gap-1.5 rounded-xl px-2.5 font-semibold text-xs transition-colors duration-150",
                agentMode
                  ? "shadow-sm"
                  : "border border-primary/40 text-primary hover:bg-primary/10"
              )}
              data-testid="agent-mode-toggle"
              disabled={!agentModeAllowed}
              onClick={() => onAgentModeChange(!agentMode)}
              title={agentModeTooltip}
              type="button"
              variant={agentMode ? "default" : "ghost"}
            >
              <Bot className="size-4" />
              {agentMode
                ? lang === "ar"
                  ? "الوكيل مفعّل"
                  : "Agent: on"
                : lang === "ar"
                  ? "الوكيل"
                  : "Agent"}
            </Button>
            {!(canUseAgentMode || hasAgentPlan) && (
              <Link
                className="px-1 text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
                href="/pricing"
              >
                {lang === "ar" ? "رقّي للوكيل" : "Unlock agent"}
              </Link>
            )}
          </div>
          <div className={styles.model}>
            <ModelSelectorCompact
              availability={availability}
              canUseAgentMode={canUseAgentMode}
              onModelChange={onModelChange}
              selectedModelId={selectedModelId}
            />
          </div>
          <PromptInputTools
            aria-label={lang === "ar" ? "أدوات الرسالة" : "Message tools"}
            className={styles.tools}
            role="group"
          >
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
              className="size-10 rounded-xl p-0"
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
              className="size-10 rounded-xl p-0"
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
              lang={lang}
              selectedModelId={selectedModelId}
              status={status}
            />
            <LiveSessionConsole lang={lang} slug={chatId} />
            <RealtimeVoiceControl lang={lang} />
          </PromptInputTools>

          <div
            className={styles.submit}
            data-testid="composer-submit-slot"
          >
            {status === "submitted" || status === "streaming" ? (
              <StopButton lang={lang} setMessages={setMessages} stop={stop} />
            ) : (
              <PromptInputSubmit
                aria-label={lang === "ar" ? "إرسال الرسالة" : "Send message"}
                className="size-11 shrink-0 rounded-2xl bg-primary text-primary-foreground shadow-sm transition-colors duration-150 hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
                data-testid="send-button"
                disabled={(!input.trim() && attachments.length === 0) || uploadQueue.length > 0}
                status={status}
              >
                <ArrowUpIcon size={16} />
              </PromptInputSubmit>
            )}
          </div>
        </PromptInputToolbar>
        {agentModeAllowed ? (
          agentMode ? (
            <p
              className="px-2 pt-2 text-xs text-muted-foreground"
              data-aux-copy="true"
              data-testid="agent-mode-usage"
            >
              {lang === "ar"
                ? `تشغيلات الوكيل المتبقية: ${agentRunsRemaining.toLocaleString(lang)}`
                : `Agent runs left: ${agentRunsRemaining.toLocaleString(lang)}`}
            </p>
          ) : (
            <p
              className="px-2 pt-2 text-xs text-muted-foreground"
              data-aux-copy="true"
              data-testid="agent-mode-hint"
            >
              {lang === "ar"
                ? "المحادثة تقرأ بيانات موصلاتك فقط. فعّل «الوكيل» لتنفيذ الإجراءات المتاحة ضمن صلاحياتك وحدود خطتك."
                : "Chat only reads your connector data. Turn on Agent mode for available actions within your permissions and plan limits."}
            </p>
          )
        ) : (
          <p className="px-2 pt-2 text-xs text-muted-foreground">
            {agentModeUnavailableMessage}
          </p>
        )}
        {agentMode ? (
          <p
            className="px-2 pt-1 text-xs text-muted-foreground"
            data-aux-copy="true"
            data-testid="agent-workflow-guidance"
          >
            {lang === "ar"
              ? "سيفهم الوكيل المطلوب، ويستخدم الأدوات المتاحة عند الحاجة، ثم يوضح ما اكتمل وما تعذّر."
              : "The Agent will understand the request, use available tools when needed, and explain what succeeded or could not be completed."}
          </p>
        ) : null}
        {agentMode && (status === "submitted" || status === "streaming") ? (
          <output
            aria-live="polite"
            className="px-2 pt-1 text-sm text-muted-foreground"
            data-testid="agent-work-progress"
          >
            {status === "submitted"
              ? lang === "ar"
                ? "وصلت المهمة، ويبدأ الوكيل العمل عليها…"
                : "Task received. The Agent is getting started…"
              : lang === "ar"
                ? "الوكيل يعمل على المهمة. سيظهر الرد والنتيجة هنا."
                : "The Agent is working on the task. Its response and result will appear here."}
          </output>
        ) : null}
      </PromptInput>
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
  lang,
  status,
  selectedModelId,
}: {
  fileInputRef: React.MutableRefObject<HTMLInputElement | null>;
  lang: "ar" | "en";
  status: UseChatHelpers<ChatMessage>["status"];
  selectedModelId: string;
}) {
  const isReasoningModel =
    selectedModelId.includes("reasoning") || selectedModelId.includes("think");

  return (
    <Button
      className="size-10 rounded-xl p-0 transition-colors hover:bg-accent"
      aria-label={lang === "ar" ? "إرفاق صورة" : "Attach image"}
      data-testid="attachments-button"
      title="PNG · JPEG"
      type="button"
      disabled={status !== "ready" || isReasoningModel}
      onClick={(event) => {
        event.preventDefault();
        fileInputRef.current?.click();
      }}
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
  needsCredit: ReadonlySet<string>,
  canUseAgentMode: boolean
): string | null {
  // A plan limit is the user's to fix, so it is named first, even before missing gateway credit.
  if (!canUseAgentMode && paidModelIds.has(modelId)) return "يحتاج خطة مدفوعة";
  // Waiting only for AI Gateway credit: the server opens it by itself once the gateway answers.
  if (needsCredit.has(modelId)) return "يتفعّل بعد شحن رصيد البوابة";
  if (unavailable.has(modelId)) return "البوابة لا تسمح بهذا النموذج";
  return null;
}

function PureModelSelectorCompact({
  availability,
  canUseAgentMode,
  selectedModelId,
  onModelChange,
}: {
  availability: ReturnType<typeof useModelAvailability>;
  canUseAgentMode: boolean;
  selectedModelId: string;
  onModelChange?: (modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { unavailable, fallbackId, needsCredit, unitsByPlan } = availability;
  const { plan } = useBilling();
  const units = unitsByPlan[plan] ?? unitsByPlan.pro ?? {};

  const blockedCount = chatModels.filter((model) =>
    modelBlockedReason(model.id, unavailable, needsCredit, canUseAgentMode)
  ).length;
  const routingOption = ROUTING_OPTIONS.find((option) => option.id === selectedModelId);
  const selectedModel = routingOption
    ? { id: routingOption.id, name: routingOption.name, provider: "routing", description: routingOption.description }
    : (chatModels.find((m) => m.id === normalizeModelId(selectedModelId)) ??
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
  const [idProvider] = routingOption ? [undefined] : shownModel.id.split("/");
  const provider = idProvider === "spacexai" ? "xai" : idProvider;

  // Provider display names
  const providerNames: Record<string, string> = {
    anthropic: "Anthropic",
    openai: "OpenAI",
    google: "Google",
    xai: "xAI",
    reasoning: "Reasoning",
  };

  return (
    <ModelSelector onOpenChange={setOpen} open={open}>
      <ModelSelectorTrigger asChild>
        <Button
          className="h-10 w-full min-w-0 justify-between rounded-xl px-2.5 text-xs"
          data-testid="model-selector-trigger"
          title={shownModel.name}
          type="button"
          variant="ghost"
        >
          {provider && <ModelSelectorLogo provider={provider} />}
          <ModelSelectorName
            data-testid={substitute ? "model-substituted" : undefined}
            title={substitute ? `${selectedModel.name} غير متاح حاليًا؛ يُجيب ${substitute.name}` : undefined}
          >
            {shownModel.name}
          </ModelSelectorName>
        </Button>
      </ModelSelectorTrigger>
      <ModelSelectorContent>
        <ModelSelectorInput placeholder="Search models..." />
        <ModelSelectorList>
          <ModelSelectorGroup heading="التوجيه التلقائي">
            {ROUTING_OPTIONS.map((option) => (
              <ModelSelectorItem
                data-testid={`routing-${option.id.slice(6)}`}
                key={option.id}
                onSelect={() => {
                  onModelChange?.(option.id);
                  setCookie("chat-model", option.id);
                  setOpen(false);
                }}
                value={`${option.id} ${option.name}`}
              >
                <ModelSelectorName title={option.description}>{option.name}</ModelSelectorName>
                {option.id === selectedModel.id && <CheckIcon className="ml-auto size-4" />}
              </ModelSelectorItem>
            ))}
          </ModelSelectorGroup>
          <ModelSelectorGroup heading="النماذج">
            <p
              className="text-muted-foreground px-2 pb-1 text-xs"
              data-testid="model-availability-summary"
            >
              {`${chatModels.length - blockedCount} متاح · ${blockedCount} محجوب، والسبب مكتوب على كل نموذج`}
            </p>
            <p
              className="text-muted-foreground px-2 pb-1 text-[11px]"
              data-testid="model-units-note"
            >
              الرسالة تُحسب من رصيدك الشهري حسب تكلفة النموذج: ×1 للأساسية، وأكثر للمتقدمة.
            </p>
          </ModelSelectorGroup>
          {Object.entries(modelsByProvider).map(
            ([providerKey, providerModels]) => (
              <ModelSelectorGroup
                heading={providerNames[providerKey] ?? providerKey}
                key={providerKey}
              >
                {providerModels.map((model) => {
                  const idProvider = model.id.split("/")[0];
                  const logoProvider = idProvider === "spacexai" ? "xai" : idProvider;
                  const blocked = modelBlockedReason(model.id, unavailable, needsCredit, canUseAgentMode);
                  const messageUnits = units[model.id] ?? 1;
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
                        <span className="text-muted-foreground ml-auto text-[11px]">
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
                      {messageUnits > 1 && (
                        <span
                          className="text-muted-foreground ml-auto text-[11px]"
                          data-testid={`model-units-${model.id}`}
                          title={`كل رسالة تستخدم ${messageUnits} وحدات من رصيدك الشهري`}
                        >
                          ×{messageUnits}
                        </span>
                      )}
                      {model.id === selectedModel.id && (
                        <CheckIcon className="ml-auto size-4" />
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
  { id: "route:auto", name: "تلقائي (AUTO)", description: "يختار الخادم النموذج حسب نوع المهمة وصعوبتها وتكلفتها" },
  { id: "route:fast", name: "سريع (FAST)", description: "أولوية السرعة" },
  { id: "route:balanced", name: "متوازن (BALANCED)", description: "توازن الجودة والتكلفة" },
  { id: "route:powerful", name: "قوي (POWERFUL)", description: "أولوية جودة النتيجة ضمن خطتك" },
  { id: "route:economy", name: "اقتصادي (ECONOMY)", description: "أقل تكلفة مناسبة للمهمة" },
] as const;

function PureStopButton({
  lang,
  stop,
  setMessages,
}: {
  lang: "ar" | "en";
  stop: () => void;
  setMessages: UseChatHelpers<ChatMessage>["setMessages"];
}) {
  return (
    <Button
      aria-label={lang === "ar" ? "إيقاف الرد" : "Stop response"}
      className="size-11 rounded-2xl bg-foreground p-1 text-background transition-colors duration-150 hover:bg-foreground/90 disabled:bg-muted disabled:text-muted-foreground"
      type="button"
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
