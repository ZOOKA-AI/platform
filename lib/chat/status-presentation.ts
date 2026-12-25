import type { ExecutionStage } from "@/lib/agents/execution-stage";

export type StatusLanguage = "ar" | "en";
export type VoiceAvailability =
  | "checking"
  | "unsupported"
  | "unavailable"
  | "unverified"
  | "ready";
export type VoiceSessionState = "idle" | "connecting" | "active" | "error";

type VoiceControlPresentation = {
  action: string;
  status: string;
  canStart: boolean;
  inSession: boolean;
};

const voiceText = {
  ar: {
    start: "ابدأ المحادثة الصوتية المباشرة",
    retry: "أعد محاولة الاتصال الصوتي",
    cancel: "إلغاء الاتصال",
    end: "إنهاء الجلسة الصوتية",
    checking: "جارٍ التحقق من الصوت",
    unsupported: "الصوت المباشر غير مدعوم",
    unavailable: "الصوت المباشر غير متاح",
    unverified: "تعذّر التحقق من الصوت",
    ready: "الصوت المباشر",
    connecting: "جارٍ الاتصال…",
    active: "الجلسة مفتوحة",
    error: "تعذّر الاتصال",
  },
  en: {
    start: "Start live voice chat",
    retry: "Retry voice connection",
    cancel: "Cancel connection",
    end: "End voice session",
    checking: "Checking voice",
    unsupported: "Live voice unsupported",
    unavailable: "Live voice unavailable",
    unverified: "Could not check voice",
    ready: "Live voice",
    connecting: "Connecting…",
    active: "Session open",
    error: "Connection failed",
  },
} as const;

/** Availability indicates capability only: it must never be presented as an active call. */
export function voiceControlPresentation(
  availability: VoiceAvailability,
  session: VoiceSessionState,
  lang: StatusLanguage
): VoiceControlPresentation {
  const copy = voiceText[lang];
  const inSession = session === "connecting" || session === "active";
  const canStart = availability === "ready" && !inSession;
  if (inSession) {
    return {
      action: session === "connecting" ? copy.cancel : copy.end,
      status: copy[session],
      canStart,
      inSession,
    };
  }
  return {
    action: canStart
      ? session === "error"
        ? copy.retry
        : copy.start
      : copy[availability],
    status:
      availability === "ready" && session === "error"
        ? copy.error
        : copy[availability],
    canStart,
    inSession,
  };
}

const stageLabels = {
  ar: {
    queued: "في الانتظار",
    running: "قيد التنفيذ",
    awaiting_approval: "بانتظار الموافقة",
    completed: "اكتملت",
    failed: "فشلت",
    cancelled: "أُلغيت",
    timed_out: "انتهت المهلة",
    blocked: "متعطلة بسبب عائق",
    stalled: "توقف الإبلاغ",
  },
  en: {
    queued: "Queued",
    running: "Running",
    awaiting_approval: "Awaiting approval",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
    timed_out: "Timed out",
    blocked: "Blocked",
    stalled: "Stalled",
  },
} satisfies Record<StatusLanguage, Record<ExecutionStage, string>>;

/** An agent's reported completion without recorded evidence is not confirmed success. */
export function executionStagePresentation(
  stage: ExecutionStage,
  evidenceRecorded: boolean,
  lang: StatusLanguage
) {
  if (stage === "completed" && !evidenceRecorded) {
    return lang === "ar" ? "إكمال غير مؤكد" : "Unconfirmed completion";
  }
  return stageLabels[lang][stage];
}
