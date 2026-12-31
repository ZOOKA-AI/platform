"use client";

import { useChat } from "@ai-sdk/react";
import { captureException } from "@sentry/nextjs";
import { DefaultChatTransport } from "ai";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import useSWR from "swr";
import { useBilling } from "@/components/billing-provider";
import { ChatHeader } from "@/components/chat-header";
import { GuestPaywallDialog } from "@/components/guest-paywall-dialog";
import { NeuralBackground } from "@/components/neural-background";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useArtifactSelector } from "@/hooks/use-artifact";
import { useAutoResume } from "@/hooks/use-auto-resume";
import { useActiveChatVisibility } from "@/hooks/use-chat-visibility";
import { useGuestQuota } from "@/hooks/use-guest-quota";
import { speakText, useVoiceMode } from "@/hooks/use-voice-mode";
import {
  readAgentModePreference,
  writeAgentModePreference,
} from "@/lib/agent/agent-mode-preference";
import {
  checkReturningConnection,
  clearConnectorDraft,
  rememberLastUserMessage,
  supersedePendingTask,
} from "@/lib/agent/pending-task";
import { localizeAgentModeErrorCause } from "@/lib/ai/agent-mode-errors";
import { refreshAgentQuotaIfNeeded } from "@/lib/ai/agent-quota-refresh";
import { modelSupportsTools } from "@/lib/ai/models";
import {
  hasCodeScope,
  type ImportScope,
  restoreCodeScope,
} from "@/lib/chat/code-scope";
import {
  placeRecoveredReply,
  pollSavedReply,
  waitingApprovalIds,
} from "@/lib/chat/reply-recovery";
import { takeWorkspaceDraft } from "@/lib/chat/workspace-draft";
import {
  CHAT_TEXT_TOO_LONG,
  chatTextLimitMessage,
} from "@/lib/chat-input-limit";
import type { Vote } from "@/lib/db/schema";
import {
  WRITE_RETRY_CODE,
  WRITE_RETRY_MESSAGE,
} from "@/lib/db/write-retry-message";
import { ChatbotError } from "@/lib/errors";
import { replyPushHeaders } from "@/lib/notifications/push-client";
import { templateChatPrompt } from "@/lib/studio";
import type { Attachment, ChatMessage } from "@/lib/types";
import { fetcher, fetchWithErrorHandlers, generateUUID } from "@/lib/utils";
import { AgentActivity } from "./agent-activity";
import { Artifact } from "./artifact";
import { useDataStream } from "./data-stream-provider";
import { Messages } from "./messages";
import { MultimodalInput } from "./multimodal-input";
import { toast } from "./toast";
import type { VisibilityType } from "./visibility-selector";

export function Chat({
  id,
  initialMessages,
  initialChatModel,
  initialVisibilityType,
  isReadonly,
  autoResume,
}: {
  id: string;
  initialMessages: ChatMessage[];
  initialChatModel: string;
  initialVisibilityType: VisibilityType;
  isReadonly: boolean;
  autoResume: boolean;
}) {
  const router = useRouter();
  const { data: session } = useSession();
  const sessionUserId = session?.user?.id ?? null;

  const sessionUserIdRef = useRef(sessionUserId);
  useEffect(() => {
    sessionUserIdRef.current = sessionUserId;
  }, [sessionUserId]);

  const { visibilityType, refreshChatHistory } = useActiveChatVisibility({
    chatId: id,
    initialVisibilityType,
    saved: autoResume,
  });
  // The SDK retains its first transport across renders of the same chat.
  const visibilityRef = useRef(visibilityType);
  useLayoutEffect(() => {
    visibilityRef.current = visibilityType;
  }, [visibilityType]);

  // Handle browser back/forward navigation
  useEffect(() => {
    const handlePopState = () => {
      // When user navigates back/forward, refresh to sync with URL
      router.refresh();
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [router]);
  const { setDataStream } = useDataStream();

  const [input, setInput] = useState<string>("");
  const [showCreditCardAlert, setShowCreditCardAlert] = useState(false);
  const [showPaywall, setShowPaywall] = useState(false);
  const [responseStopped, setResponseStopped] = useState(false);
  const { isGuest, lang, canUseAgentMode, refreshAgentUsage, organizationId } =
    useBilling();
  const { voiceMode } = useVoiceMode();
  const lastSpokenRef = useRef<string | null>(null);
  const searchParams = useSearchParams();
  const guestQuota = useGuestQuota();
  const isWorkAssistant = searchParams.get("mode") === "work";
  const [currentModelId, setCurrentModelId] = useState(initialChatModel);
  const [agentMode, setAgentMode] = useState(
    () =>
      searchParams.get("mode") === "work" &&
      canUseAgentMode &&
      modelSupportsTools(initialChatModel)
  );
  const currentModelIdRef = useRef(currentModelId);
  const agentModeRef = useRef(agentMode);
  const agentRunPendingRef = useRef(false);
  const [recovering, setRecovering] = useState(false);
  const retryInFlight = useRef(false);
  const importScopes = useRef(new Map<string, ImportScope>());
  const reconnecting = useRef<string | null>(null);
  const noRecovery = useRef(false);
  const decisions = useRef(new Set<string>());
  const [savingDenial, setSavingDenial] = useState(false);
  const pendingDenials = useRef(new Set<Promise<void>>());
  const sentDecisions = useRef(new Set<string>());
  const delayedContinue = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const recoveryRef = useRef<AbortController | null>(null);
  // Set by the server when a long run stopped at its limit; the client continues once by itself.
  const pendingContinuationRef = useRef(false);
  const autoContinuesRef = useRef(0);
  const continueRef = useRef<(() => void) | null>(null);
  const recoverRef = useRef<
    | ((
        turnId: string,
        pendingApprovalIds?: string[],
        background?: boolean
      ) => void)
    | null
  >(null);

  useEffect(() => {
    currentModelIdRef.current = currentModelId;
  }, [currentModelId]);
  useEffect(() => {
    agentModeRef.current = agentMode;
  }, [agentMode]);
  useEffect(() => {
    if (!canUseAgentMode && agentMode) {
      setAgentMode(false);
    }
  }, [agentMode, canUseAgentMode]);
  const restoredPreference = useRef<{ chatId: string; userId: string } | null>(
    null
  );
  // Restore the user's own choice after mount (never during render: storage is browser-only).
  // The server still decides on every request whether Agent mode may run.
  useEffect(() => {
    if (!sessionUserId) {
      restoredPreference.current = null;
      return;
    }
    // Once per chat and user: later changes must come from the user's toggle.
    if (
      restoredPreference.current?.chatId === id &&
      restoredPreference.current.userId === sessionUserId
    ) {
      return;
    }
    restoredPreference.current = { chatId: id, userId: sessionUserId };
    if (isWorkAssistant) {
      return;
    }
    const remembered = readAgentModePreference(sessionUserId, id);
    if (
      remembered &&
      canUseAgentMode &&
      modelSupportsTools(currentModelIdRef.current)
    ) {
      setAgentMode(true);
    }
  }, [id, sessionUserId, isWorkAssistant, canUseAgentMode]);
  const changeAgentMode = useCallback(
    (next: boolean) => {
      setAgentMode(next);
      writeAgentModePreference(sessionUserId, id, next);
    },
    [id, sessionUserId]
  );

  const {
    messages,
    setMessages,
    sendMessage: rawSendMessage,
    status,
    stop: stopRequest,
    clearError,
    regenerate: rawRegenerate,
    resumeStream,
    addToolApprovalResponse: submitDecision,
  } = useChat<ChatMessage>({
    id,
    messages: initialMessages,
    generateId: generateUUID,
    sendAutomaticallyWhen: ({ messages: currentMessages }) => {
      const last = currentMessages.at(-1);
      if (!decisions.current.size || last?.role !== "assistant") {
        return false;
      }
      const block = last.parts.slice(
        last.parts.findLastIndex((p) => p.type === "step-start") + 1
      );
      const resume = block.some(
        (part) =>
          "state" in part &&
          part.state === "approval-responded" &&
          "approval" in part &&
          decisions.current.has(part.approval.id) &&
          (part.approval?.approved === true ||
            part.type === "tool-updateDocument")
      );
      // Wait for every sibling so one click cannot consume a partial batch.
      // Plain denials are saved separately and never start another run.
      if (
        !resume ||
        block.some(
          (part) => "state" in part && part.state === "approval-requested"
        )
      ) {
        return false;
      }
      for (const id of decisions.current) {
        sentDecisions.current.add(id);
      }
      decisions.current.clear();
      return true;
    },
    transport: new DefaultChatTransport({
      api: "/api/chat",
      fetch: fetchWithErrorHandlers,
      prepareReconnectToStreamRequest({ api, id, requestMetadata }) {
        const turnId = (requestMetadata as { turnId: string }).turnId;
        reconnecting.current = turnId;
        noRecovery.current = false;
        return {
          api: `${api}/${encodeURIComponent(id)}/stream?turnId=${encodeURIComponent(turnId)}`,
        };
      },
      async prepareSendMessagesRequest(request) {
        clearTimeout(delayedContinue.current);
        recoveryRef.current?.abort();
        setRecovering(false);
        reconnecting.current = null;
        noRecovery.current = false;
        const lastMessage = request.messages.at(-1);
        const isToolApprovalContinuation =
          lastMessage?.role !== "user" ||
          request.messages.some((msg) =>
            msg.parts?.some((part) => {
              const state = (part as { state?: string }).state;
              return (
                state === "approval-responded" || state === "output-denied"
              );
            })
          );

        const headers = new Headers(request.headers);
        const turn = request.messages.findLast(
          (message) => message.role === "user"
        );
        if (turn) {
          restoreCodeScope(
            importScopes.current,
            JSON.stringify([request.id, turn.id]),
            headers
          );
        }
        for (const [key, value] of Object.entries(
          await replyPushHeaders(sessionUserIdRef.current)
        )) {
          headers.set(key, value);
        }
        return {
          headers,
          body: {
            id: request.id,
            ...(isToolApprovalContinuation
              ? { messages: request.messages }
              : { message: lastMessage }),
            ...(isGuest && !isToolApprovalContinuation
              ? { history: request.messages.slice(0, -1) }
              : {}),
            routePath: "/",
            selectedChatModel: currentModelIdRef.current,
            selectedVisibilityType: visibilityRef.current,
            agentMode: agentModeRef.current,
            ...request.body,
          },
        };
      },
    }),
    onData: (dataPart) => {
      if (dataPart.type === "data-appendMessage") {
        const turnId = reconnecting.current;
        if (turnId) {
          const saved = JSON.parse(dataPart.data) as ChatMessage;
          if (saved.role === "assistant" && Array.isArray(saved.parts)) {
            setMessages((current) =>
              placeRecoveredReply(current, saved, turnId)
            );
          }
        }
        return;
      }
      if (dataPart.type === "data-continuation") {
        pendingContinuationRef.current = Boolean(dataPart.data?.autoContinue);
        return;
      }
      if (dataPart.type === "data-redacted-messages") {
        const redacted = new Map(
          dataPart.data.map((message) => [message.id, message.parts])
        );
        setMessages((current) =>
          current.map((message) =>
            redacted.has(message.id)
              ? {
                  ...message,
                  parts: redacted.get(message.id) as ChatMessage["parts"],
                }
              : message
          )
        );
        return;
      }
      setDataStream((ds) => (ds ? [...ds, dataPart] : []));
    },
    onFinish: ({ isAbort, isDisconnect, isError, messages: completed }) => {
      const resuming = reconnecting.current;
      reconnecting.current = null;
      const last = completed.at(-1);
      const turn = completed.findLast((message) => message.role === "user");
      const interrupted = isAbort || isDisconnect || isError;
      setResponseStopped(interrupted);
      const continueNow =
        pendingContinuationRef.current && !interrupted && !resuming;
      pendingContinuationRef.current = false;
      if (continueNow && !isGuest && autoContinuesRef.current < 1) {
        // One automatic "continue" per message the user sent, so a long task is not handed back
        // half done; a second stop is left to the user.
        delayedContinue.current = setTimeout(
          () => continueRef.current?.(),
          600
        );
      } else if (
        !isAbort &&
        !isGuest &&
        !isReadonly &&
        !noRecovery.current &&
        turn &&
        (isDisconnect ||
          isError ||
          (resuming === turn.id && last?.role === "user"))
      ) {
        // The SDK also calls onFinish when reconnect returned 204. There
        // may be no Redis and the original POST can still be finishing.
        recoverRef.current?.(
          turn.id,
          waitingApprovalIds(last?.parts ?? [], "approval-responded")
        );
      }
      const completedAgentRun =
        agentRunPendingRef.current || agentModeRef.current;
      agentRunPendingRef.current = false;
      refreshAgentQuotaIfNeeded({
        refresh: () => {
          refreshAgentUsage().catch(() => undefined);
        },
        agentMode: completedAgentRun,
        completed: !interrupted,
        interrupted,
      });
      if (isGuest) {
        if (guestQuota.isExhausted()) {
          setShowPaywall(true);
        }
        return;
      }
      refreshChatHistory().catch(() => undefined);
    },
    onError: (error) => {
      noRecovery.current =
        (error instanceof ChatbotError && error.type !== "offline") ||
        error.message === WRITE_RETRY_CODE ||
        error.cause === WRITE_RETRY_CODE;
      setResponseStopped(true);
      const failedAgentRun = agentRunPendingRef.current || agentModeRef.current;
      agentRunPendingRef.current = false;
      refreshAgentQuotaIfNeeded({
        refresh: () => {
          refreshAgentUsage().catch(() => undefined);
        },
        agentMode: failedAgentRun,
        error,
      });
      captureException(new Error("Chat stream failed"), {
        tags: { area: "chat-stream" },
      });
      if (
        error.message === WRITE_RETRY_CODE ||
        error.cause === WRITE_RETRY_CODE
      ) {
        toast({ type: "error", description: WRITE_RETRY_MESSAGE[lang] });
      } else if (
        error instanceof ChatbotError &&
        error.type === "payment_required"
      ) {
        guestQuota.markExhausted();
        setShowPaywall(true);
      } else if (
        error.message?.includes("AI Gateway requires a valid credit card")
      ) {
        setShowCreditCardAlert(true);
      } else if (error instanceof ChatbotError) {
        const cause =
          error.cause === CHAT_TEXT_TOO_LONG
            ? chatTextLimitMessage(lang)
            : localizeAgentModeErrorCause(error.cause, lang);
        toast({
          type: "error",
          description:
            typeof cause === "string"
              ? cause
              : lang === "ar"
                ? "انقطع الرد أو تعذّر إكماله. احتفظنا بالجزء المكتمل؛ أعد المحاولة."
                : "The response was interrupted. The completed text is preserved; please retry.",
        });
      } else {
        toast({
          type: "error",
          description:
            lang === "ar"
              ? "انقطع الرد أو تعذّر إكماله. احتفظنا بالجزء المكتمل؛ أعد المحاولة."
              : "The response was interrupted. The completed text is preserved; please retry.",
        });
      }
    },
  });

  const regenerate = useCallback<typeof rawRegenerate>(
    (...args) => {
      supersedePendingTask(id);
      return rawRegenerate(...args);
    },
    [id, rawRegenerate]
  );

  // Both composers can receive a tap before React renders the submitted
  // state. Claim the retry synchronously and never interrupt read-only recovery.
  const retryResponse = useCallback(() => {
    if (
      status !== "error" ||
      recovering ||
      isReadonly ||
      retryInFlight.current
    ) {
      return;
    }
    retryInFlight.current = true;
    setResponseStopped(false);
    regenerate()
      .catch(() => setResponseStopped(true))
      .finally(() => {
        retryInFlight.current = false;
      });
  }, [isReadonly, recovering, regenerate, status]);

  const sendMessage = useCallback<typeof rawSendMessage>(
    async (...args) => {
      // Invalidate an outstanding OAuth probe synchronously, before any save can yield.
      supersedePendingTask(id);
      // The denial endpoint can only update the last assistant message.
      // Keep that turn current until all outstanding writes have settled.
      while (pendingDenials.current.size) {
        await Promise.all(pendingDenials.current);
      }
      setResponseStopped(false);
      clearTimeout(delayedContinue.current);
      setRecovering(false);
      recoveryRef.current?.abort();
      autoContinuesRef.current = 0;
      if (isGuest) {
        if (guestQuota.isExhausted()) {
          setShowPaywall(true);
          return Promise.resolve();
        }
        guestQuota.consume();
      }
      if (!isGuest && agentModeRef.current) {
        agentRunPendingRef.current = true;
      }
      const sent = args[0] as
        | { id?: string; parts?: Array<{ type: string; text?: string }> }
        | undefined;
      const sentText = (sent?.parts ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");
      if (hasCodeScope(new Headers(args[1]?.headers))) {
        clearConnectorDraft(id);
      } else {
        rememberLastUserMessage(id, sentText, sent?.id);
      }
      decisions.current.clear();
      return rawSendMessage(...args);
    },
    [isGuest, guestQuota, rawSendMessage, id]
  );

  continueRef.current = () => {
    sendMessage({
      role: "user",
      parts: [{ type: "text", text: lang === "ar" ? "كمّل" : "continue" }],
    });
    // sendMessage resets the counter for a new user turn; this send is the automatic one.
    autoContinuesRef.current = 1;
  };
  const stop = useCallback<typeof stopRequest>(async () => {
    clearTimeout(delayedContinue.current);
    recoveryRef.current?.abort();
    setRecovering(false);
    pendingContinuationRef.current = false;
    decisions.current.clear();
    await stopRequest();
  }, [stopRequest]);
  const addToolApprovalResponse = useCallback<typeof submitDecision>(
    async (answer) => {
      if (
        sentDecisions.current.has(answer.id) ||
        decisions.current.has(answer.id)
      ) {
        return Promise.resolve();
      }
      recoveryRef.current?.abort();
      setRecovering(false);
      decisions.current.add(answer.id);
      if (!answer.approved && !isGuest) {
        const last = messages.at(-1);
        const card = last?.parts.find(
          (part) =>
            "state" in part &&
            part.state === "approval-requested" &&
            "approval" in part &&
            part.approval?.id === answer.id
        );
        if (!last || !card || !("toolCallId" in card)) {
          decisions.current.delete(answer.id);
          return;
        }
        if (card.type !== "tool-updateDocument") {
          const save = (async () => {
            try {
              const response = await fetch(
                `/api/chat/${encodeURIComponent(id)}/denial`,
                {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  keepalive: true,
                  signal: AbortSignal.timeout(15_000),
                  body: JSON.stringify({
                    messageId: last.id,
                    toolCallId: card.toolCallId,
                    approvalId: answer.id,
                  }),
                }
              );
              if (response.status !== 204) {
                throw new Error("denial_not_confirmed");
              }
            } catch {
              decisions.current.delete(answer.id);
              toast({
                type: "error",
                description:
                  lang === "ar"
                    ? "تعذّر تأكيد حفظ الرفض. حدّث المحادثة وتحقق من حالة الطلب."
                    : "Could not confirm the denial. Reload the chat to check the request.",
              });
              return;
            }
            // A persisted denial is final. Don't show it as executing or
            // resubmit it against a later turn reusing the same call ID.
            setMessages((current) =>
              current.map((message) =>
                message.id === last.id
                  ? {
                      ...message,
                      parts: message.parts.map((part) =>
                        "toolCallId" in part &&
                        part.toolCallId === card.toolCallId &&
                        "state" in part &&
                        (part.state === "approval-requested" ||
                          part.state === "approval-responded") &&
                        "approval" in part &&
                        part.approval.id === answer.id &&
                        part.approval.approved !== true
                          ? {
                              ...part,
                              state: "output-denied" as const,
                              approval: {
                                id: answer.id,
                                approved: false as const,
                              },
                            }
                          : part
                      ),
                    }
                  : message
              )
            );
            // A sibling resume takes a snapshot immediately. Only trigger
            // it after the confirmed denial is final in the SDK's history.
            if (decisions.current.has(answer.id)) {
              await submitDecision(answer);
            }
          })();
          pendingDenials.current.add(save);
          setSavingDenial(true);
          try {
            await save;
          } finally {
            pendingDenials.current.delete(save);
            setSavingDenial(pendingDenials.current.size > 0);
          }
          return;
        }
      }
      return submitDecision(answer);
    },
    [id, isGuest, lang, messages, submitDecision, setMessages]
  );

  recoverRef.current = (turnId, pendingApprovalIds, background = false) => {
    recoveryRef.current?.abort();
    const controller = new AbortController();
    recoveryRef.current = controller;
    if (!background) {
      setRecovering(true);
    }
    pollSavedReply({
      chatId: id,
      turnId,
      pendingApprovalIds,
      notBefore: 0,
      signal: controller.signal,
    }).then((saved) => {
      if (controller.signal.aborted) {
        return;
      }
      setRecovering(false);
      if (!saved) {
        if (!background) {
          setResponseStopped(true);
        }
        return;
      }
      setMessages((current) =>
        placeRecoveredReply(current, saved as unknown as ChatMessage, turnId)
      );
      clearError();
      setResponseStopped(false);
      refreshChatHistory().catch(() => undefined);
      toast({
        type: "success",
        description:
          lang === "ar"
            ? "استعدنا آخر رد محفوظ دون إعادة إرسال الطلب."
            : "Restored the saved reply without resending the request.",
      });
    });
  };
  const watchApproval = useCallback((turnId: string, approvalIds: string[]) => {
    recoverRef.current?.(turnId, approvalIds, true);
  }, []);
  useEffect(
    () => () => {
      clearTimeout(delayedContinue.current);
      recoveryRef.current?.abort();
    },
    []
  );

  // Back from a provider's consent screen (?connected=<provider> or ?connect_error=<provider>):
  // check the connection live, then resume the request that needed it. A failed check keeps the
  // request so Repair can resume it later; nothing is resent without a VERIFIED connection.
  const resumedRef = useRef(false);
  useEffect(() => {
    const connected = searchParams.get("connected");
    const failed = searchParams.get("connect_error");
    if (resumedRef.current || (!connected && !failed)) {
      return;
    }
    resumedRef.current = true;
    window.history.replaceState({}, "", `/chat/${id}`);
    if (failed) {
      toast({
        type: "error",
        description:
          lang === "ar"
            ? `لم يكتمل ربط ${failed}. استخدم «إصلاح الاتصال» من لوحة الموصلات.`
            : `Connecting ${failed} did not complete. Use Repair connection in the Connectors panel.`,
      });
      return;
    }
    checkReturningConnection(
      id,
      connected as string,
      searchParams.get("googleProducts")
    ).then(({ verified, provider, task, state, httpStatus }) => {
      if (verified) {
        toast({
          type: "success",
          description:
            lang === "ar"
              ? `تم التحقق من ${provider} بقراءة حية.${task ? " نستأنف طلبك." : ""}`
              : `${provider} verified by a live read.${task ? " Resuming your request." : ""}`,
        });
        if (task) {
          sendMessage({
            role: "user",
            parts: [{ type: "text", text: task.text }],
          });
        }
        return;
      }
      toast({
        type: "error",
        description:
          lang === "ar"
            ? `${provider}: ${state ?? "لم يُتحقق"} (HTTP ${httpStatus ?? "—"}). لم نستأنف الطلب.`
            : `${provider}: ${state ?? "not verified"} (HTTP ${httpStatus ?? "—"}). The request was not resumed.`,
      });
    });
  }, [searchParams, id, lang, sendMessage]);

  // The workspace home opens a draft for review. Do not auto-send it or an
  // unrelated demo, support query or template on this navigation.
  const [workspaceDraft] = useState(() => searchParams.get("workspaceDraft"));
  useEffect(() => {
    if (
      workspaceDraft &&
      sessionUserId &&
      organizationId &&
      !initialMessages.length
    ) {
      const text = takeWorkspaceDraft(
        { userId: sessionUserId, organizationId },
        workspaceDraft
      );
      if (text) {
        setInput((current) => current || text);
      }
    }
  }, [workspaceDraft, sessionUserId, organizationId, initialMessages.length]);

  const urlQuery = searchParams.get("query");
  // A studio template card hands the whole template over as chat context.
  const urlTemplate = searchParams.get("template");
  const templateQuery = urlTemplate ? templateChatPrompt(urlTemplate) : null;

  // A visitor who tried the landing-page demo and then signed up should land
  // in the app with that first request already running.
  const [demoHandoff, setDemoHandoff] = useState<string | null>(null);
  useEffect(() => {
    if (
      workspaceDraft !== null ||
      isGuest ||
      urlQuery ||
      initialMessages.length > 0
    ) {
      return;
    }
    try {
      const raw = window.sessionStorage.getItem("zooka-demo-handoff");
      if (!raw) {
        return;
      }
      window.sessionStorage.removeItem("zooka-demo-handoff");
      const parsed = JSON.parse(raw) as { prompt?: string; at?: number };
      if (parsed.prompt && Date.now() - (parsed.at ?? 0) < 6 * 60 * 60 * 1000) {
        setDemoHandoff(parsed.prompt.slice(0, 1900));
      }
    } catch {
      // ignore unreadable storage
    }
  }, [workspaceDraft, isGuest, urlQuery, initialMessages.length]);

  const query =
    workspaceDraft === null ? (urlQuery ?? templateQuery ?? demoHandoff) : null;

  const [hasAppendedQuery, setHasAppendedQuery] = useState(false);

  useEffect(() => {
    if (query && !hasAppendedQuery) {
      sendMessage({
        role: "user" as const,
        parts: [{ type: "text", text: query }],
      });

      setHasAppendedQuery(true);
      window.history.replaceState({}, "", `/chat/${id}`);
    }
  }, [query, sendMessage, hasAppendedQuery, id]);

  const { data: votes } = useSWR<Vote[]>(
    messages.length >= 2 && !isGuest ? `/api/vote?chatId=${id}` : null,
    fetcher
  );

  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const isArtifactVisible = useArtifactSelector((state) => state.isVisible);

  useAutoResume({
    autoResume: autoResume && !isReadonly && !isGuest,
    initialMessages,
    resumeStream,
    watchApproval,
  });

  // Voice chat: read a finished assistant reply out loud when voice mode is on.
  useEffect(() => {
    if (!voiceMode || status !== "ready") {
      return;
    }
    const lastAssistant = [...messages]
      .reverse()
      .find((message) => message.role === "assistant");
    if (!lastAssistant) {
      return;
    }
    const parts = (lastAssistant.parts ?? []) as {
      type: string;
      text?: string;
    }[];
    const text = parts
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text as string)
      .join(" ")
      .trim();
    if (!text) {
      return;
    }
    const key = `${lastAssistant.id}:${text.length}`;
    if (lastSpokenRef.current === key) {
      return;
    }
    lastSpokenRef.current = key;
    speakText(text, lang);
  }, [voiceMode, status, messages, lang]);

  return (
    <>
      <div
        className="overscroll-behavior-contain bg-background relative isolate flex h-dvh min-w-0 touch-pan-y flex-col"
        data-app-shell
      >
        <NeuralBackground />
        <ChatHeader
          chatId={id}
          isReadonly={isReadonly}
          selectedVisibilityType={visibilityType}
        />

        <Messages
          addToolApprovalResponse={addToolApprovalResponse}
          agentModeEnabled={agentMode && modelSupportsTools(currentModelId)}
          canUseAgentMode={canUseAgentMode}
          chatId={id}
          isArtifactVisible={isArtifactVisible}
          isReadonly={isReadonly}
          isWorkAssistant={isWorkAssistant}
          lang={lang}
          messages={messages}
          onRetryDraft={(draft) =>
            setInput((current) =>
              current.trim() ? `${current}\n\n${draft}` : draft
            )
          }
          onSelectWorkPrompt={setInput}
          regenerate={regenerate}
          responseStopped={responseStopped}
          selectedModelId={initialChatModel}
          setMessages={setMessages}
          status={recovering ? "submitted" : status}
          votes={votes}
        />

        <Artifact
          addToolApprovalResponse={addToolApprovalResponse}
          agentMode={agentMode}
          attachments={attachments}
          chatId={id}
          input={input}
          isReadonly={isReadonly}
          lang={lang}
          messages={messages}
          onAgentModeChange={changeAgentMode}
          onRetry={retryResponse}
          regenerate={regenerate}
          selectedModelId={currentModelId}
          selectedVisibilityType={visibilityType}
          sendMessage={sendMessage}
          setAttachments={setAttachments}
          setInput={setInput}
          setMessages={setMessages}
          status={recovering || savingDenial ? "submitted" : status}
          stop={stop}
          votes={votes}
        />

        <div className="sticky bottom-0 z-1 mx-auto flex w-full max-w-4xl shrink-0 gap-2 border-t-0 bg-transparent pr-[max(0.5rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] md:px-4 md:pb-4">
          {recovering && (
            <div
              className="text-muted-foreground px-2 py-1 text-sm"
              role="status"
            >
              {lang === "ar"
                ? "جارٍ التحقق من الرد المحفوظ دون تكرار الطلب…"
                : "Checking for a saved reply without resending…"}
            </div>
          )}
          {!isReadonly && (
            <MultimodalInput
              agentMode={agentMode}
              attachments={attachments}
              chatId={id}
              input={input}
              messages={messages}
              onAgentModeChange={changeAgentMode}
              onModelChange={(modelId) => {
                setCurrentModelId(modelId);
                if (!modelSupportsTools(modelId)) {
                  setAgentMode(false);
                }
              }}
              onRetry={retryResponse}
              privateDraft={workspaceDraft !== null}
              selectedModelId={currentModelId}
              selectedVisibilityType={visibilityType}
              sendMessage={sendMessage}
              setAttachments={setAttachments}
              setInput={setInput}
              setMessages={setMessages}
              status={recovering || savingDenial ? "submitted" : status}
              stop={stop}
            />
          )}
        </div>
      </div>

      <AgentActivity lang={lang} messages={messages} status={status} />

      <GuestPaywallDialog onOpenChange={setShowPaywall} open={showPaywall} />

      <AlertDialog
        onOpenChange={setShowCreditCardAlert}
        open={showCreditCardAlert}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Activate AI Gateway</AlertDialogTitle>
            <AlertDialogDescription>
              This application requires{" "}
              {process.env.NODE_ENV === "production" ? "the owner" : "you"} to
              activate Vercel AI Gateway.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                window.open(
                  "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%3Fmodal%3Dadd-credit-card",
                  "_blank"
                );
                window.location.href = "/";
              }}
            >
              Activate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
