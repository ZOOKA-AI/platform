"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Hand,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Smartphone,
  Square,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LiveFrame } from "./browser-frame";

type State =
  | "loading"
  | "ready"
  | "running"
  | "taken_over"
  | "paused"
  | "ended"
  | "stopping"
  | "unavailable";
type Action = "pause" | "resume" | "take_over" | "return_control" | "stop";
type Command =
  | { kind: "click"; x: number; y: number }
  | { kind: "scroll"; deltaY: number }
  | { kind: "type"; text: string; submit: boolean }
  | { kind: "viewport"; mode: "phone" | "desktop" };
const button =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-medium hover:bg-muted disabled:opacity-50";

export function TaskBrowserPanel({
  sessionId,
  lang,
  streaming,
}: {
  sessionId: string;
  lang: "ar" | "en";
  streaming: boolean;
}) {
  const ar = lang === "ar";
  const [expanded, setExpanded] = useState(streaming);
  const [frame, setFrame] = useState<{
    src: string;
    generation: string;
  } | null>(null);
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [reservedHeight, setReservedHeight] = useState<number>();
  const [error, setError] = useState(false);
  const [text, setText] = useState("");
  const [retry, setRetry] = useState(0);
  const [phone, setPhone] = useState(false);
  const [visible, setVisible] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const base = `/api/workspace/browser/sessions/${sessionId}`;
  const ended = state === "ended";
  const human = state === "taken_over";
  const paused = state === "paused";
  useEffect(() => {
    const node = panel.current;
    if (!node) {
      return;
    }
    let inView = true;
    function update() {
      setVisible(inView && !document.hidden);
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  useEffect(() => {
    if (!expanded || !visible || busy || ended) {
      setFrame(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function poll() {
      try {
        const response = await fetch(`${base}/frame?retry=${retry}`, {
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10_000),
          ]),
        });
        if (controller.signal.aborted) {
          return;
        }
        if (response.status === 423) {
          setState("stopping");
          setFrame(null);
          setError(false);
          return;
        }
        if ([401, 403, 404, 410].includes(response.status)) {
          setState("ended");
          setFrame(null);
          return;
        }
        const generation = response.headers.get("x-browser-generation");
        const status = response.headers.get("x-browser-status");
        const holder = response.headers.get("x-browser-holder");
        if (
          !response.ok ||
          !generation ||
          response.headers.get("content-type") !== "image/png" ||
          (status !== "taken_over" &&
            status !== "ready" &&
            status !== "running" &&
            status !== "paused") ||
          holder !== (status === "taken_over" ? "human" : "agent")
        ) {
          throw new Error("no_frame");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) {
          return;
        }
        setFrame({ src: URL.createObjectURL(blob), generation });
        setState(status);
        timer = setTimeout(poll, status === "paused" ? 5000 : 1800);
      } catch {
        if (!controller.signal.aborted) {
          setFrame(null);
          setState("unavailable");
        }
      }
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [base, busy, ended, expanded, visible, retry]);
  useEffect(
    () => () => {
      if (frame) {
        URL.revokeObjectURL(frame.src);
      }
    },
    [frame]
  );

  const displayedGeneration = useRef<string | null>(null);
  useEffect(() => {
    if (frame && displayedGeneration.current !== frame.generation) {
      setText("");
      displayedGeneration.current = frame.generation;
    }
  }, [frame]);
  async function send(command: Action | Command) {
    if (
      pending.current ||
      ended ||
      (typeof command !== "string" &&
        (!human || !frame || frame.generation !== displayedGeneration.current))
    ) {
      return;
    }
    // Avoid moving the chat while waiting for the updated frame, especially
    // when the portrait viewport is taller than the message above it.
    setReservedHeight(panel.current?.offsetHeight);
    pending.current = true;
    setBusy(true);
    setError(false);
    try {
      const control = typeof command === "string";
      const response = await fetch(`${base}/${control ? "control" : "input"}`, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          ...(!control && frame
            ? { "x-browser-generation": frame.generation }
            : {}),
        },
        body: JSON.stringify(control ? { action: command } : command),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        throw new Error("refused");
      }
      const data = await response.json();
      if (data.session?.id !== sessionId) {
        throw new Error("refused");
      }
      if (command === "stop") {
        if (data.session.status !== "stopped") {
          throw new Error("refused");
        }
        setState("ended");
      } else {
        setState("loading");
      }
    } catch {
      setError(true);
    } finally {
      setText("");
      setBusy(false);
      pending.current = false;
    }
  }
  const labels: Record<State, string> = ar
    ? {
        loading: "جارٍ الاتصال",
        ready: "التحكم مع زوكا",
        running: "التحكم مع زوكا",
        taken_over: "أنت المتحكم",
        paused: "متوقف مؤقتًا",
        ended: "انتهت الجلسة أو تعذّر الوصول",
        stopping: "توقّف الوصول والإغلاق غير مؤكّد",
        unavailable: "تعذّر جلب الصورة",
      }
    : {
        loading: "Connecting",
        ready: "ZOOKA has control",
        running: "ZOOKA has control",
        taken_over: "You have control",
        paused: "Paused",
        ended: "Session ended or inaccessible",
        stopping: "Access revoked, closure unconfirmed",
        unavailable: "Frame unavailable",
      };
  return (
    <section
      className="bg-card text-card-foreground mx-auto w-full max-w-xl min-w-0 overflow-hidden rounded-2xl border p-3 shadow-sm"
      data-testid="task-browser"
      dir={ar ? "rtl" : "ltr"}
      ref={panel}
      style={{
        minHeight:
          expanded && !ended && (busy || state === "loading")
            ? reservedHeight
            : undefined,
      }}
    >
      <button
        aria-expanded={expanded}
        className="flex min-h-10 w-full items-center gap-2 text-start text-sm"
        onClick={() => {
          setExpanded(!expanded);
          setText("");
        }}
        type="button"
      >
        <Monitor size={17} />
        <strong>{ar ? "متصفح المهمة" : "Task browser"}</strong>
        <span className="text-muted-foreground ms-auto text-xs" role="status">
          {expanded ? labels[state] : ar ? "عرض الجلسة" : "Show session"}
        </span>
        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {expanded && !ended && (
        <>
          {frame && !busy ? (
            <div
              className={`mx-auto overflow-hidden rounded-xl border-2 ${human ? "border-emerald-500" : "border-blue-500"} ${phone ? "max-w-[min(100%,28dvh)]" : ""}`}
            >
              <LiveFrame
                controlled={human}
                key={frame.generation}
                lang={lang}
                onClickPoint={(point) => send({ kind: "click", ...point })}
                onError={() => {
                  setFrame(null);
                  setState("unavailable");
                }}
                onLoad={() => {
                  const img = panel.current?.querySelector("img");
                  if (img) {
                    setPhone(img.naturalHeight > img.naturalWidth);
                  }
                }}
                src={frame.src}
              />
            </div>
          ) : (
            <div className="bg-muted text-muted-foreground grid min-h-28 place-items-center rounded-xl text-xs">
              {state === "stopping" && !busy ? (
                ar ? (
                  "أعد محاولة إغلاق التبويب"
                ) : (
                  "Retry closing this tab"
                )
              ) : state === "unavailable" && !busy ? (
                <button
                  className={button}
                  onClick={() => setRetry(retry + 1)}
                  type="button"
                >
                  <RefreshCw size={14} />
                  {ar ? "إعادة الاتصال" : "Reconnect"}
                </button>
              ) : ar ? (
                "في انتظار صورة من المتصفح…"
              ) : (
                "Waiting for a browser frame…"
              )}
            </div>
          )}
          {error && (
            <p className="text-destructive mt-2 text-xs" role="alert">
              {ar
                ? "تعذّر تأكيد الأمر. راجع الصفحة قبل إعادة المحاولة."
                : "Command unconfirmed. Check the page before retrying."}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {frame && !busy && (
              <>
                <button
                  className="bg-primary text-primary-foreground inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm"
                  onClick={() => send(human ? "return_control" : "take_over")}
                  type="button"
                >
                  <Hand size={15} />
                  {human
                    ? ar
                      ? "إعادة التحكم لزوكا"
                      : "Return control"
                    : ar
                      ? "التحكم"
                      : "Take control"}
                </button>
                {!human && (
                  <button
                    className={button}
                    onClick={() => send(paused ? "resume" : "pause")}
                    type="button"
                  >
                    {paused ? <Play size={14} /> : <Pause size={14} />}
                    {paused
                      ? ar
                        ? "استئناف"
                        : "Resume"
                      : ar
                        ? "إيقاف مؤقت"
                        : "Pause"}
                  </button>
                )}
              </>
            )}
            <button
              className={button}
              disabled={busy}
              onClick={() => send("stop")}
              type="button"
            >
              <Square size={13} />
              {state === "stopping"
                ? ar
                  ? "إعادة الإغلاق"
                  : "Retry close"
                : ar
                  ? "إنهاء"
                  : "End"}
            </button>
          </div>
          {frame && human && !busy && (
            <div className="mt-3 space-y-2 border-t pt-3">
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  className={button}
                  onClick={() =>
                    send({
                      kind: "viewport",
                      mode: phone ? "desktop" : "phone",
                    })
                  }
                  type="button"
                >
                  {phone ? <Monitor size={15} /> : <Smartphone size={15} />}
                  {phone
                    ? ar
                      ? "عرض الكمبيوتر"
                      : "Desktop layout"
                    : ar
                      ? "عرض الهاتف"
                      : "Phone layout"}
                </button>
                <button
                  aria-label={ar ? "تمرير لأعلى" : "Scroll up"}
                  className={button}
                  onClick={() => send({ kind: "scroll", deltaY: -420 })}
                  type="button"
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  aria-label={ar ? "تمرير لأسفل" : "Scroll down"}
                  className={button}
                  onClick={() => send({ kind: "scroll", deltaY: 420 })}
                  type="button"
                >
                  <ArrowDown size={16} />
                </button>
              </div>
              <p className="text-muted-foreground text-xs">
                {ar
                  ? "المس الحقل في الصورة ثم اكتب هنا. تجنّب كلمات المرور ورموز التحقق."
                  : "Tap a field in the image, then type here. Keep passwords and codes private."}
              </p>
              <div className="flex min-w-0 gap-1">
                <input
                  aria-label={ar ? "نص الحقل" : "Field text"}
                  autoComplete="off"
                  className="min-w-0 flex-1 rounded-lg border px-2 text-base"
                  dir="auto"
                  maxLength={500}
                  onChange={(e) => setText(e.target.value)}
                  value={text}
                />
                <button
                  className={button}
                  disabled={!text}
                  onClick={() => send({ kind: "type", text, submit: false })}
                  type="button"
                >
                  {ar ? "كتابة" : "Type"}
                </button>
                <button
                  className={button}
                  disabled={Boolean(text)}
                  onClick={() => send({ kind: "type", text: "", submit: true })}
                  type="button"
                >
                  Enter
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
