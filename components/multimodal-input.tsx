"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import equal from "fast-deep-equal";
import {
  AudioLines,
  Bot,
  CheckIcon,
  ChevronDown,
  Ellipsis,
  Plus,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  type Dispatch,
  memo,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { useLocalStorage, useWindowSize } from "usehooks-ts";
import { DeviceCheck } from "@/components/agent/device-check";
import { useAgentStarter } from "@/components/agent-starter";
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
import { CodeImportButton } from "@/components/code-import-button";
import { LiveSessionConsole } from "@/components/live-session-console";
import { RealtimeVoiceControl } from "@/components/realtime-voice-control";
import { VoiceInputButton } from "@/components/voice-input-button";
import { speakText, useVoiceMode } from "@/hooks/use-voice-mode";
import { agentPresets, resolvePresetModelId } from "@/lib/ai/agent-presets";
import { isRetiredOpenAISelection } from "@/lib/ai/model-aliases";
import {
  chatModels,
  DEFAULT_CHAT_MODEL,
  modelSupportsTools,
  modelsByProvider,
  normalizeModelId,
  paidModelIds,
} from "@/lib/ai/models";
import { registryModel } from "@/lib/ai/routing/registry";
import { codeScopeHeaders, type ImportScope } from "@/lib/chat/code-scope";
import {
  type QueuedMessage,
  queuedMessageParts,
  takeNextQueued,
} from "@/lib/chat/message-queue";
import {
  chatTextCounterState,
  chatTextLimitMessage,
  MAX_CHAT_TEXT_LENGTH,
} from "@/lib/chat-input-limit";
import { AGENT_DRAFT_KEY, parseAgentDraft } from "@/lib/studio-media";
import type { Attachment, ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useModelAvailability } from "./ai-elements/use-model-availability";
import {
  PromptInput,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
  PromptInputTools,
} from "./elements/prompt-input";
import { ArrowUpIcon, StopIcon } from "./icons";
import styles from "./multimodal-input.module.css";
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
  privateDraft = false,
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
  privateDraft?: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const presetsRef = useRef<HTMLDetailsElement>(null);
  const availability = useModelAvailability();
  const { width } = useWindowSize();
  const {
    canUseAgentMode,
    hasAgentPlan,
    agentRunsRemaining,
    lang,
    isGuest,
    organizationId,
  } = useBilling();
  const { voiceMode, toggleVoiceMode } = useVoiceMode();
  const { blockedReason } = resolveComposerModel(
    selectedModelId,
    availability,
    canUseAgentMode
  );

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

  const [localStorageInput, saveLocalInput] = useLocalStorage("input", "");

  // A workspace handoff must neither overwrite nor restore a shared draft.
  const setLocalStorageInput = useCallback(
    (value: string) => {
      if (!privateDraft) {
        saveLocalInput(value);
      }
    },
    [privateDraft, saveLocalInput]
  );

  useEffect(() => {
    if (!privateDraft && textareaRef.current) {
      const domValue = textareaRef.current.value;
      // Prefer DOM value over localStorage to handle hydration
      let finalValue = domValue || localStorageInput || "";
      if (!isGuest && !finalValue && messages.length === 0) {
        try {
          const draft = parseAgentDraft(
            sessionStorage.getItem(AGENT_DRAFT_KEY)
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
  }, [privateDraft, localStorageInput, setInput, isGuest, messages.length]);

  useEffect(() => {
    setLocalStorageInput(input);
  }, [input, setLocalStorageInput]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadQueue, setUploadQueue] = useState<string[]>([]);
  const [extrasOpen, setExtrasOpen] = useState(false);
  // Messages written while a reply is still streaming. They wait here, visible and removable,
  // and go out one at a time as each reply finishes, so a new request never cuts the current one.
  const [queued, setQueued] = useState<QueuedMessage[]>([]);
  // Stopping a reply also holds the queue: the user may have stopped because the plan changed.
  const [queuePaused, setQueuePaused] = useState(false);
  const stopAndHold = useCallback(() => {
    setQueuePaused(true);
    stop();
  }, [stop]);
  const extrasId = useId();

  const submitForm = useCallback(
    (text = input, scope?: ImportScope) => {
      if (text.length > MAX_CHAT_TEXT_LENGTH) {
        toast.error(chatTextLimitMessage(lang));
        return;
      }
      const workMode =
        new URLSearchParams(window.location.search).get("mode") === "work"
          ? "?mode=work"
          : "";
      window.history.pushState({}, "", `/chat/${chatId}${workMode}`);

      const outgoing = {
        role: "user" as const,
        parts: [
          ...attachments.map((attachment) => ({
            type: "file" as const,
            url: attachment.url,
            name: attachment.name,
            mediaType: attachment.contentType,
          })),
          ...(text.trim() ? [{ type: "text" as const, text }] : []),
        ],
      };
      if (scope) {
        sendMessage(outgoing, { headers: codeScopeHeaders(scope) });
      } else {
        sendMessage(outgoing);
      }

      setAttachments([]);
      setLocalStorageInput("");
      resetHeight();
      setInput("");

      if (width && width > 768) {
        textareaRef.current?.focus();
      }
    },
    [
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
    ]
  );

  const starter = useAgentStarter({
    enabled:
      agentMode &&
      agentModeAllowed &&
      agentRunsRemaining > 0 &&
      availability.ready &&
      !blockedReason &&
      !isGuest &&
      !privateDraft &&
      !voiceMode &&
      status === "ready" &&
      messages.length === 0 &&
      input === "" &&
      attachments.length === 0 &&
      uploadQueue.length === 0 &&
      queued.length === 0,
    lang,
    send: submitForm,
  });

  const queueForm = useCallback(() => {
    if (input.length > MAX_CHAT_TEXT_LENGTH) {
      toast.error(chatTextLimitMessage(lang));
      return;
    }
    if (!input.trim() && attachments.length === 0) {
      return;
    }
    setQueued((current) => [
      ...current,
      {
        id: `${Date.now()}-${current.length}`,
        text: input.trim(),
        attachments,
      },
    ]);
    setAttachments([]);
    setLocalStorageInput("");
    resetHeight();
    setInput("");
  }, [
    input,
    lang,
    attachments,
    setAttachments,
    setLocalStorageInput,
    resetHeight,
    setInput,
  ]);

  useEffect(() => {
    if (blockedReason) {
      // Changing the selection is not authorization to drain an old queue.
      if (queued.length) {
        setQueuePaused(true);
      }
      return;
    }
    const due = takeNextQueued(status, queued, queuePaused);
    if (!due) {
      return;
    }
    setQueued(due.rest);
    sendMessage({ role: "user", parts: queuedMessageParts(due.next) });
  }, [status, queued, queuePaused, sendMessage, blockedReason]);

  useEffect(() => {
    if (queued.length === 0) {
      setQueuePaused(false);
    }
  }, [queued.length]);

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
    [sendMessage, setAttachments, setLocalStorageInput, resetHeight, setInput]
  );

  const handleVoiceTranscript = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      if (
        voiceMode &&
        !blockedReason &&
        status !== "streaming" &&
        status !== "submitted" &&
        trimmed.length <= MAX_CHAT_TEXT_LENGTH
      ) {
        submitText(trimmed);
        return;
      }
      setInput((previous) =>
        previous.trim() ? `${previous.trim()} ${trimmed}` : trimmed
      );
      if (width && width > 768) {
        textareaRef.current?.focus();
      }
    },
    [voiceMode, status, submitText, setInput, width, blockedReason]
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
        lang === "ar" ? "مفيش رد أقرأه لسه." : "There is no reply to read yet."
      );
      return;
    }
    const started = speakText(lastReplyText, lang);
    if (!started) {
      toast.error(
        lang === "ar"
          ? "المتصفح لا يدعم القراءة الصوتية."
          : "This browser cannot read text aloud."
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
          (attachment) => attachment !== undefined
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
    [setAttachments, uploadFile]
  );

  const handlePaste = useCallback(
    async (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) {
        return;
      }

      const imageItems = Array.from(items).filter((item) =>
        item.type.startsWith("image/")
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
            attachment.contentType !== undefined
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
    [setAttachments, uploadFile]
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
    <div
      className={cn(
        styles.root,
        "relative flex w-full min-w-0 flex-col gap-2",
        className
      )}
    >
      {messages.length === 0 &&
        !blockedReason &&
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
            <Sparkles aria-hidden="true" className="text-primary size-3.5" />
            <span>{lang === "ar" ? "مهام جاهزة" : "Task templates"}</span>
            <ChevronDown
              aria-hidden="true"
              className={styles.templateChevron}
            />
          </summary>
          <fieldset
            aria-label={
              lang === "ar" ? "مهام الوكيل الجاهزة" : "Agent task templates"
            }
            className={styles.templateList}
          >
            {agentPresets.map((preset) => {
              const presetModelId = resolvePresetModelId(
                preset,
                availability.unavailable
              );
              if (!presetModelId) {
                return null;
              }
              return (
                <Button
                  className="h-auto min-h-10 min-w-0 rounded-xl text-start text-xs whitespace-normal"
                  data-testid={`agent-preset-${preset.id}`}
                  key={preset.id}
                  onClick={() => {
                    onModelChange?.(presetModelId);
                    setInput(preset.prompt[lang]);
                    if (presetsRef.current) {
                      presetsRef.current.open = false;
                    }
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

      {!isGuest && organizationId && selectedVisibilityType === "private" && (
        <CodeImportButton
          canSend={
            !blockedReason &&
            status === "ready" &&
            !agentMode &&
            !voiceMode &&
            attachments.length === 0 &&
            uploadQueue.length === 0 &&
            queued.length === 0
          }
          key={JSON.stringify([chatId, organizationId])}
          lang={lang}
          onSend={submitForm}
          organizationId={organizationId}
          prompt={input}
          target={textareaRef}
        />
      )}
      <PromptInput
        className="border-border/70 bg-background/95 focus-within:border-primary/40 rounded-[1.75rem] border p-2 shadow-[0_2px_12px_-4px_rgb(0_0_0/0.12)] backdrop-blur transition-[border-color,box-shadow] duration-200 focus-within:shadow-[0_4px_20px_-6px_rgb(0_0_0/0.18)] sm:p-2.5"
        data-testid="message-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (blockedReason || (!input.trim() && attachments.length === 0)) {
            return;
          }
          if (status === "submitted" || status === "streaming") {
            queueForm();
          } else {
            submitForm();
          }
        }}
      >
        {blockedReason && (
          <p
            className="text-muted-foreground px-2 text-sm"
            data-testid="model-send-blocked"
            role="status"
          >
            {lang === "ar"
              ? `${blockedReason}. اختر نموذجًا متاحًا لإرسال رسالتك.`
              : "This model is unavailable. Choose an available model to send your message."}
          </p>
        )}
        {queued.length > 0 ? (
          <ol
            aria-label={lang === "ar" ? "رسائل في الانتظار" : "Queued messages"}
            className="flex flex-col gap-1 px-1 pb-1"
            data-testid="queued-messages"
          >
            {queuePaused ? (
              <li className="text-muted-foreground flex items-center justify-between gap-2 px-2 text-xs">
                <span>
                  {lang === "ar"
                    ? "الرسائل دي مستنية تأكيدك."
                    : "These messages are on hold."}
                </span>
                <Button
                  className="h-7 rounded-full px-3 text-xs"
                  data-testid="queue-resume"
                  disabled={
                    Boolean(blockedReason) ||
                    status === "submitted" ||
                    status === "streaming"
                  }
                  onClick={() => setQueuePaused(false)}
                  type="button"
                  variant="outline"
                >
                  {lang === "ar" ? "ابعت التالي" : "Send next"}
                </Button>
              </li>
            ) : null}
            {queued.map((item, index) => (
              <li
                className="bg-muted/60 flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs"
                key={item.id}
              >
                <span className="text-muted-foreground shrink-0 tabular-nums">
                  {lang === "ar" ? `التالي ${index + 1}` : `Next ${index + 1}`}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {item.text ||
                    (lang === "ar"
                      ? `${item.attachments.length} صورة`
                      : `${item.attachments.length} image(s)`)}
                </span>
                <Button
                  aria-label={
                    lang === "ar" ? "إلغاء هذه الرسالة" : "Remove this message"
                  }
                  className="size-7 shrink-0 rounded-full p-0"
                  data-testid={`queued-remove-${index}`}
                  onClick={() =>
                    setQueued((current) =>
                      current.filter((entry) => entry.id !== item.id)
                    )
                  }
                  type="button"
                  variant="ghost"
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            ))}
          </ol>
        ) : null}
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
                    currentAttachments.filter((a) => a.url !== attachment.url)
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
        {blockedReason
          ? null
          : status === "error" && (
              <div
                className="text-destructive flex items-center justify-between gap-3 px-2 text-sm"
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
            aria-label={
              agentMode
                ? lang === "ar"
                  ? "رسالتك للوكيل"
                  : "Message the agent"
                : undefined
            }
            className="text-foreground placeholder:text-muted-foreground/80 min-w-0 resize-none border-0! border-none! bg-transparent px-2.5 pt-2.5 pb-1 text-base leading-relaxed ring-0 outline-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none md:text-base"
            data-testid="multimodal-input"
            maxHeight={360}
            minHeight={48}
            {...starter.field}
            onChange={(event) => {
              if (!starter.handleInput(event)) {
                setInput(event.target.value);
              }
            }}
            placeholder={
              starter.placeholder ??
              (agentMode
                ? lang === "ar"
                  ? "اكتب المهمة للوكيل…"
                  : "Describe the task for the Agent…"
                : lang === "ar"
                  ? "اكتب رسالتك…"
                  : "Send a message…")
            }
            ref={textareaRef}
            rows={1}
            style={{
              maxHeight: "min(360px, var(--composer-draft-cap, 40dvh))",
            }}
            value={input}
          />
          {starter.hint}
          {chatTextCounterState(input.length) === "hidden" ? null : (
            <div
              aria-live="polite"
              className={cn(
                "px-2 pb-1 text-end text-xs tabular-nums",
                chatTextCounterState(input.length) === "over"
                  ? "text-destructive font-semibold"
                  : chatTextCounterState(input.length) === "warning"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground"
              )}
              data-testid="chat-char-counter"
            >
              {input.length.toLocaleString(lang === "ar" ? "ar-EG" : "en-US")} /{" "}
              {MAX_CHAT_TEXT_LENGTH.toLocaleString(
                lang === "ar" ? "ar-EG" : "en-US"
              )}
              {chatTextCounterState(input.length) === "over"
                ? lang === "ar"
                  ? " — قسّم الرسالة"
                  : " — split the message"
                : null}
            </div>
          )}
        </div>
        <PromptInputToolbar className={styles.toolbar}>
          {/* One row, like a chat app: add and mode on the start side, model, dictation and send
              on the end side. On a narrow box the voice extras fold behind "More" but stay
              mounted, so a live call or a voice session keeps running while folded. */}
          <div className={styles.start}>
            <AttachmentsButton
              fileInputRef={fileInputRef}
              lang={lang}
              selectedModelId={selectedModelId}
              status={status}
            />
            <Button
              aria-label={lang === "ar" ? "الوكيل" : "Agent"}
              aria-pressed={agentMode}
              className={cn(
                "h-10 gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors duration-150",
                agentMode
                  ? "shadow-sm"
                  : "border-primary/40 text-primary hover:bg-primary/10 border"
              )}
              data-testid="agent-mode-toggle"
              disabled={!agentModeAllowed}
              onClick={() => onAgentModeChange(!agentMode)}
              title={
                agentMode && agentModeAllowed
                  ? `${agentModeTooltip} · ${
                      lang === "ar"
                        ? `المتبقي ${agentRunsRemaining.toLocaleString(lang)}`
                        : `${agentRunsRemaining.toLocaleString(lang)} left`
                    }`
                  : agentModeTooltip
              }
              type="button"
              variant={agentMode ? "default" : "ghost"}
            >
              <Bot className="size-4" />
              <span className={styles.agentLabel}>
                {agentMode
                  ? lang === "ar"
                    ? "الوكيل مفعّل"
                    : "Agent: on"
                  : lang === "ar"
                    ? "الوكيل"
                    : "Agent"}
              </span>
            </Button>
            {!(canUseAgentMode || hasAgentPlan) && (
              <Link
                className="text-muted-foreground hover:text-foreground px-1 text-xs underline underline-offset-2"
                href="/pricing"
              >
                {lang === "ar" ? "رقّي للوكيل" : "Unlock agent"}
              </Link>
            )}
            <Button
              aria-controls={extrasId}
              aria-expanded={extrasOpen}
              aria-label={
                lang === "ar" ? "أدوات صوتية أكثر" : "More voice tools"
              }
              className={cn(styles.moreToggle, "size-10 rounded-full p-0")}
              data-testid="composer-more-toggle"
              onClick={() => setExtrasOpen((open) => !open)}
              type="button"
              variant={extrasOpen ? "secondary" : "ghost"}
            >
              <Ellipsis className="size-4" />
            </Button>
          </div>

          <PromptInputTools
            aria-label={lang === "ar" ? "أدوات الرسالة" : "Message tools"}
            className={styles.extras}
            data-open={extrasOpen ? "true" : "false"}
            id={extrasId}
            role="group"
          >
            {/* Tap the speaker to hear the last reply; the wave toggles hands-free voice chat.
                The microphone is only requested when a mic control is tapped. */}
            <Button
              aria-label={
                lang === "ar" ? "اسمع آخر رد" : "Listen to the last reply"
              }
              className="size-10 rounded-full p-0"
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
              className="size-10 rounded-full p-0"
              data-testid="voice-mode-toggle"
              onClick={() => {
                if (!voiceMode) {
                  // This click is the gesture that unlocks audio playback.
                  speakText(
                    lang === "ar"
                      ? "الوضع الصوتي مفعّل. تكلّم وسأرد عليك بصوت عالٍ."
                      : "Voice mode is on. Speak and I will answer out loud.",
                    lang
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
            <LiveSessionConsole
              key={JSON.stringify([
                organizationId,
                chatId,
                selectedVisibilityType,
              ])}
              lang={lang}
              slug={chatId}
            />
            <RealtimeVoiceControl lang={lang} />
          </PromptInputTools>

          <div className={styles.end}>
            <div className={styles.model}>
              <ModelSelectorCompact
                availability={availability}
                canUseAgentMode={canUseAgentMode}
                onModelChange={onModelChange}
                selectedModelId={selectedModelId}
              />
            </div>
            <VoiceInputButton
              disabled={uploadQueue.length > 0}
              lang={lang}
              onTranscript={handleVoiceTranscript}
            />
            <div className={styles.submit} data-testid="composer-submit-slot">
              {status === "submitted" || status === "streaming" ? (
                <>
                  {input.trim() || attachments.length > 0 ? (
                    <Button
                      aria-label={
                        lang === "ar"
                          ? "أضفها للتالي بعد الرد"
                          : "Send after this reply"
                      }
                      className="me-1 size-10 rounded-full p-0"
                      data-testid="queue-button"
                      disabled={
                        Boolean(blockedReason) || uploadQueue.length > 0
                      }
                      title={
                        lang === "ar"
                          ? "هتتبعت لوحدها أول ما الرد الحالي يخلص"
                          : "Goes out on its own when the current reply finishes"
                      }
                      type="submit"
                      variant="secondary"
                    >
                      <ArrowUpIcon size={16} />
                    </Button>
                  ) : null}
                  <StopButton
                    lang={lang}
                    setMessages={setMessages}
                    stop={stopAndHold}
                  />
                </>
              ) : (
                <PromptInputSubmit
                  aria-label={lang === "ar" ? "إرسال الرسالة" : "Send message"}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground size-10 shrink-0 rounded-full shadow-sm transition-colors duration-150 disabled:shadow-none"
                  data-testid="send-button"
                  disabled={
                    Boolean(blockedReason) ||
                    (!input.trim() && attachments.length === 0) ||
                    uploadQueue.length > 0
                  }
                  status={status}
                >
                  <ArrowUpIcon size={16} />
                </PromptInputSubmit>
              )}
            </div>
          </div>
        </PromptInputToolbar>
        {agentModeAllowed ? (
          agentMode ? (
            <p
              className="text-muted-foreground px-2 pt-1 text-[11px]"
              data-aux-copy="true"
              data-testid="agent-mode-usage"
            >
              {lang === "ar"
                ? `تشغيلات الوكيل المتبقية: ${agentRunsRemaining.toLocaleString(lang)}`
                : `Agent runs left: ${agentRunsRemaining.toLocaleString(lang)}`}
            </p>
          ) : messages.length > 0 ? null : (
            <p
              className="text-muted-foreground px-2 pt-2 text-xs"
              data-aux-copy="true"
              data-testid="agent-mode-hint"
            >
              {lang === "ar"
                ? "المحادثة تقرأ بيانات موصلاتك فقط. فعّل «الوكيل» لتنفيذ الإجراءات المتاحة ضمن صلاحياتك وحدود خطتك."
                : "Chat only reads your connector data. Turn on Agent mode for available actions within your permissions and plan limits."}
            </p>
          )
        ) : (
          <p className="text-muted-foreground px-2 pt-2 text-xs">
            {agentModeUnavailableMessage}
          </p>
        )}
        {agentModeAllowed && agentMode && <DeviceCheck lang={lang} />}
        {agentMode && messages.length === 0 ? (
          <p
            className="text-muted-foreground px-2 pt-1 text-xs"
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
            className="text-muted-foreground px-2 pt-1 text-sm"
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
    if (
      prevProps.chatId !== nextProps.chatId ||
      prevProps.input !== nextProps.input ||
      prevProps.privateDraft !== nextProps.privateDraft
    ) {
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
  }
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
  // Images are refused only by a model the registry marks without vision. Grok 4.20 Reasoning
  // reads images, so the word "reasoning" in its id is no reason to disable the button.
  const known = registryModel(selectedModelId);
  const isReasoningModel = known
    ? !known.vision
    : selectedModelId.endsWith("-thinking") ||
      (selectedModelId.includes("reasoning") &&
        !selectedModelId.includes("non-reasoning"));

  return (
    <Button
      aria-label={lang === "ar" ? "إرفاق صورة" : "Attach image"}
      className="hover:bg-accent size-10 rounded-full p-0 transition-colors"
      data-testid="attachments-button"
      disabled={status !== "ready" || isReasoningModel}
      onClick={(event) => {
        event.preventDefault();
        fileInputRef.current?.click();
      }}
      title="PNG · JPEG"
      type="button"
      variant="ghost"
    >
      <Plus className="size-5" />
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
  availability: ReturnType<typeof useModelAvailability>,
  canUseAgentMode: boolean
): string | null {
  const { unavailable, needsCredit, accessDenied, coolingDown } = availability;
  if (registryModel(modelId)?.awaitingAccessVerification) {
    return "لم يتم تأكيد إتاحة النموذج لهذا الحساب بعد";
  }
  // A plan limit is the user's to fix, so it is named first, even before missing gateway credit.
  if (!canUseAgentMode && paidModelIds.has(modelId)) {
    return "يحتاج خطة مدفوعة";
  }
  // Waiting only for AI Gateway credit: the server opens it by itself once the gateway answers.
  if (needsCredit.has(modelId)) {
    return "يتفعّل بعد شحن رصيد البوابة";
  }
  if (accessDenied.has(modelId)) {
    return "البوابة لا تسمح بهذا النموذج";
  }
  if (coolingDown.has(modelId)) {
    return "متوقف مؤقتًا بعد تعذّر الرد أكثر من مرة";
  }
  if (unavailable.has(modelId)) {
    return "غير متاح في إعدادات الخدمة الحالية";
  }
  return null;
}

// The server selects the replacement for a retired OpenAI choice after
// checking the actual turn, the user's plan and the available providers.
function resolveComposerModel(
  selectedModelId: string,
  availability: ReturnType<typeof useModelAvailability>,
  canUseAgentMode: boolean
) {
  const { unavailable, fallbackId, needsCredit } = availability;
  const routingOption = isRetiredOpenAISelection(selectedModelId)
    ? {
        id: selectedModelId,
        name: "اختيار بديل تلقائي",
        description: "يختار الخادم نموذجًا متاحًا ضمن حدود التكلفة",
      }
    : ROUTING_OPTIONS.find((option) => option.id === selectedModelId);
  const selectedModel = routingOption
    ? {
        id: routingOption.id,
        name: routingOption.name,
        provider: "routing",
        description: routingOption.description,
      }
    : (chatModels.find((m) => m.id === normalizeModelId(selectedModelId)) ??
      chatModels.find((m) => m.id === DEFAULT_CHAT_MODEL) ??
      chatModels[0]);
  // A remembered pick the gateway no longer serves is answered by the fallback model: name that one
  // on the button instead of the model that is not actually running (production: "Claude Haiku 4.5"
  // shown while gpt-4.1-mini answered every reply).
  const fallback = unavailable.has(selectedModel.id) && fallbackId;
  const substitute =
    !routingOption &&
    fallback &&
    needsCredit.has(selectedModel.id) &&
    !modelBlockedReason(fallback, availability, canUseAgentMode)
      ? (chatModels.find((m) => m.id === fallback) ?? null)
      : null;
  const shownModel = substitute ?? selectedModel;
  return {
    routingOption,
    selectedModel,
    substitute,
    shownModel,
    blockedReason: routingOption
      ? null
      : modelBlockedReason(shownModel.id, availability, canUseAgentMode),
  };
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
  useEffect(() => {
    // This shortcut opens only the chooser. Selection and availability checks
    // remain with the composer. Never submit a message from the URL.
    if (new URLSearchParams(window.location.search).get("panel") === "models") {
      setOpen(true);
    }
  }, []);
  const { unitsByPlan, ready } = availability;
  const { plan } = useBilling();
  const units = unitsByPlan[plan] ?? unitsByPlan.pro ?? {};

  const blocked = new Map<string, string>();
  for (const model of chatModels) {
    const reason = modelBlockedReason(model.id, availability, canUseAgentMode);
    if (reason) {
      blocked.set(model.id, reason);
    }
  }
  const { routingOption, selectedModel, substitute, shownModel } =
    resolveComposerModel(selectedModelId, availability, canUseAgentMode);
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
    <ModelSelector
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          availability.refreshHealth();
        }
      }}
      open={open}
    >
      <ModelSelectorTrigger asChild>
        <Button
          className="h-10 w-full min-w-0 justify-between rounded-xl px-2.5 text-xs"
          data-testid="model-selector-trigger"
          title={blocked.get(shownModel.id) ?? shownModel.name}
          type="button"
          variant="ghost"
        >
          {provider && <ModelSelectorLogo provider={provider} />}
          <ModelSelectorName
            data-testid={substitute ? "model-substituted" : undefined}
            title={
              substitute
                ? `${selectedModel.name} غير متاح حاليًا؛ يُجيب ${substitute.name}`
                : undefined
            }
          >
            {shownModel.name}
            {blocked.has(shownModel.id) && " · غير متاح"}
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
                <ModelSelectorName title={option.description}>
                  {option.name}
                </ModelSelectorName>
                {option.id === selectedModel.id && (
                  <CheckIcon className="ml-auto size-4" />
                )}
              </ModelSelectorItem>
            ))}
          </ModelSelectorGroup>
          <div>
            <p
              className="text-muted-foreground px-2 pb-1 text-xs"
              data-testid="model-availability-summary"
            >
              {ready
                ? `${chatModels.length - blocked.size} متاح · ${blocked.size} محجوب`
                : availability.failed
                  ? "تعذّر التحقق من النماذج. أعد فتح القائمة للمحاولة."
                  : "جارٍ التحقق من النماذج…"}
            </p>
            <p
              className="text-muted-foreground px-2 pb-1 text-[11px]"
              data-testid="model-units-note"
            >
              الرسالة تُحسب من رصيدك الشهري حسب تكلفة النموذج: ×1 للأساسية، وأكثر
              للمتقدمة.
            </p>
          </div>
          {ready &&
            Object.entries(modelsByProvider).map(([providerKey, models]) => {
              const providerModels = models.filter(
                (model) => !blocked.has(model.id)
              );
              if (!providerModels.length) {
                return null;
              }
              return (
                <ModelSelectorGroup
                  heading={providerNames[providerKey] ?? providerKey}
                  key={providerKey}
                >
                  {providerModels.map((model) => {
                    const idProvider = model.id.split("/")[0];
                    const logoProvider =
                      idProvider === "spacexai" ? "xai" : idProvider;
                    const messageUnits = units[model.id] ?? 1;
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
              );
            })}
          {ready && blocked.size > 0 && (
            <ModelSelectorGroup
              data-testid="blocked-models"
              heading="النماذج غير المتاحة"
            >
              {chatModels.map((model) => {
                const reason = blocked.get(model.id);
                if (!reason) {
                  return null;
                }
                const providerId = model.id.split("/")[0];
                return (
                  <ModelSelectorItem
                    aria-disabled="true"
                    data-testid={`model-blocked-${model.id}`}
                    disabled
                    key={model.id}
                    value={`blocked ${model.id} ${model.name}`}
                  >
                    <ModelSelectorLogo
                      provider={providerId === "spacexai" ? "xai" : providerId}
                    />
                    <ModelSelectorName>{model.name}</ModelSelectorName>
                    <span className="text-muted-foreground ml-auto max-w-1/2 text-[11px] whitespace-normal">
                      {reason}
                    </span>
                  </ModelSelectorItem>
                );
              })}
            </ModelSelectorGroup>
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
    name: "تلقائي (AUTO)",
    description: "يختار الخادم النموذج حسب نوع المهمة وصعوبتها وتكلفتها",
  },
  { id: "route:fast", name: "سريع (FAST)", description: "أولوية السرعة" },
  {
    id: "route:balanced",
    name: "متوازن (BALANCED)",
    description: "توازن الجودة والتكلفة",
  },
  {
    id: "route:powerful",
    name: "قوي (POWERFUL)",
    description: "أولوية جودة النتيجة ضمن خطتك",
  },
  {
    id: "route:economy",
    name: "اقتصادي (ECONOMY)",
    description: "أقل تكلفة مناسبة للمهمة",
  },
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
      className="bg-foreground text-background hover:bg-foreground/90 disabled:bg-muted disabled:text-muted-foreground size-10 rounded-full p-1 transition-colors duration-150"
      data-testid="stop-button"
      onClick={(event) => {
        event.preventDefault();
        stop();
        setMessages((messages) => messages);
      }}
      type="button"
    >
      <StopIcon size={14} />
    </Button>
  );
}

const StopButton = memo(PureStopButton);
