"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAgentStarter } from "@/components/agent-starter";
import { useBilling } from "@/components/billing-provider";
import { Response } from "@/components/elements/response";

interface Source {
  title: string;
  url: string;
}
interface Turn {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
}

interface Props {
  plan: string;
  used: number;
  limit: number;
}

export function AgentConsole({ plan, used, limit }: Props) {
  const turnSequence = useRef(0);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [exportFormat, setExportFormat] = useState("");
  const [pending, setPending] = useState(false);
  const [usedNow, setUsedNow] = useState(used);
  const [error, setError] = useState<string | null>(null);
  const exportAttempt = useRef<{
    message: string;
    format: string;
    key: string;
  } | null>(null);
  const sending = useRef(false);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (turns.length > 0 || pending) {
      scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
    }
  }, [turns.length, pending]);

  async function send(text = input) {
    const message = text.trim();
    if (!message || sending.current) {
      return;
    }
    turnSequence.current += 1;
    const requestId = String(turnSequence.current);
    sending.current = true;
    const previous = exportAttempt.current;
    const retrying = Boolean(
      exportFormat &&
        previous?.message === message &&
        previous.format === exportFormat
    );
    const attempt = exportFormat
      ? retrying && previous
        ? previous
        : { message, format: exportFormat, key: crypto.randomUUID() }
      : null;
    exportAttempt.current = attempt;
    setError(null);
    setInput("");
    if (!retrying) {
      setTurns((prev) => [
        ...prev,
        { id: requestId, role: "user", content: message },
      ]);
    }
    setPending(true);

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(attempt ? { "idempotency-key": attempt.key } : {}),
        },
        body: JSON.stringify({
          message,
          exportFormat: exportFormat || undefined,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        reply?: string;
        sources?: Source[];
        error?: string;
        used?: number;
        limit?: number;
        plan?: string;
      };

      if (
        attempt &&
        (data.error === "agent_export_in_progress" ||
          response.status >= 500 ||
          (response.ok && !data.reply))
      ) {
        setInput((current) => current || message);
        setError("الطلب لم يكتمل بعد. أعد المحاولة لاسترجاع نفس النتيجة.");
        return;
      }
      exportAttempt.current = null;
      if (response.status === 429) {
        setError(
          `وصلت لحد خطتك (${data.limit ?? limit} تشغيل شهريًا). رقِّ الخطة لتكمل.`
        );
        return;
      }
      if (!response.ok || !data.reply) {
        setError(
          response.status === 401
            ? "انتهت الجلسة. سجّل الدخول من جديد."
            : data.error === "agent_not_configured"
              ? "الوكيل التنفيذي غير مفعّل بعد على هذه المنصة. استخدم «الوكيل» داخل الشات حتى يتم تفعيله."
              : data.error === "agent_export_failed"
                ? "تعذّر إنشاء الملف. جرّب مرة أخرى."
                : "تعذر الوصول للوكيل الآن. جرّب بعد قليل."
        );
        return;
      }

      setTurns((prev) => [
        ...prev,
        {
          id: requestId,
          role: "assistant",
          content: data.reply as string,
          sources: Array.isArray(data.sources) ? data.sources.slice(0, 5) : [],
        },
      ]);
      if (typeof data.used === "number") {
        setUsedNow(data.used);
      }
    } catch {
      if (attempt) {
        setInput((current) => current || message);
      }
      setError("تعذر الاتصال. تحقّق من الشبكة وجرّب مرة أخرى.");
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const { lang, isGuest, canUseAgentMode, agentRunsRemaining } = useBilling();
  const ar = lang === "ar";
  const starter = useAgentStarter({
    enabled:
      !isGuest &&
      canUseAgentMode &&
      agentRunsRemaining > 0 &&
      usedNow < limit &&
      !pending &&
      !exportFormat &&
      turns.length === 0 &&
      input === "",
    lang,
    send,
  });

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div>
          <p className="text-muted-foreground text-sm">
            {ar ? "الوكيل التنفيذي" : "Executive agent"}
          </p>
          <p className="text-lg font-semibold">
            {usedNow} / {limit} {ar ? "تشغيل — خطة" : "runs ·"} {plan}
          </p>
        </div>
        <Link
          className="hover:bg-accent rounded-lg border px-3 py-1.5 text-sm"
          href="/workspace/billing"
        >
          {ar ? "إدارة الخطة" : "Manage plan"}
        </Link>
      </div>

      <div
        className="min-h-[320px] flex-1 space-y-3 overflow-y-auto rounded-xl border p-4"
        ref={scroller}
      >
        {turns.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {ar
              ? "جرّب «لخّص آخر رسائل العملاء»، «جهّز خطة محتوى الأسبوع»، أو «ابحث عن منافس في الشارقة»."
              : "Try “Summarize recent customer messages”, “Plan this week's content”, or “Find a competitor in Sharjah”."}
          </p>
        ) : null}
        {turns.map((turn) =>
          turn.role === "user" ? (
            <div
              className="bg-primary text-primary-foreground ms-auto max-w-[85%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap"
              key={`${turn.role}-${turn.id}`}
            >
              {turn.content}
            </div>
          ) : (
            <div
              className="bg-card me-auto max-w-[85%] rounded-xl border px-3 py-2 text-sm"
              data-testid="agent-reply"
              key={`${turn.role}-${turn.id}`}
            >
              <Response>{turn.content}</Response>
              {turn.sources && turn.sources.length > 0 ? (
                <ol className="text-muted-foreground mt-2 flex flex-col gap-1 border-t pt-2 text-xs">
                  {turn.sources.map((source, sourceIndex) => (
                    <li key={source.url}>
                      [{sourceIndex + 1}]{" "}
                      <a
                        className="hover:text-foreground underline"
                        href={source.url}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {source.title || source.url}
                      </a>
                    </li>
                  ))}
                </ol>
              ) : null}
            </div>
          )
        )}
        {pending ? (
          <p className="bg-card text-muted-foreground me-auto rounded-xl border px-3 py-2 text-sm">
            {ar ? "الوكيل يعمل…" : "Agent working…"}
          </p>
        ) : null}
      </div>

      {error ? (
        <p className="border-destructive/40 bg-destructive/10 rounded-lg border px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <select
          aria-label={ar ? "صيغة الرد" : "Response format"}
          className="min-h-11 rounded-xl border px-2 text-sm"
          onChange={(event) => setExportFormat(event.target.value)}
          value={exportFormat}
        >
          <option value="">{ar ? "رد نصي" : "Text"}</option>
          <option value="pdf">PDF</option>
          <option value="docx">Word</option>
          <option value="xlsx">Excel</option>
        </select>
        <textarea
          aria-label={ar ? "رسالتك للوكيل" : "Message the agent"}
          className="focus:ring-ring placeholder:text-muted-foreground/80 min-h-[44px] min-w-0 flex-[1_1_18rem] resize-none rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2"
          {...starter.field}
          onChange={(event) => {
            if (!starter.handleInput(event)) {
              setInput(event.target.value);
            }
          }}
          onKeyDown={(event) => {
            starter.field.onKeyDown?.(event);
            if (
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229 &&
              event.key === "Enter" &&
              !event.shiftKey
            ) {
              event.preventDefault();
              send();
            }
          }}
          placeholder={
            starter.placeholder ??
            (ar
              ? "اكتب رسالتك… (Enter للإرسال)"
              : "Type a message… (Enter to send)")
          }
          rows={1}
          value={input}
        />
        <button
          className="bg-primary text-primary-foreground min-h-11 rounded-xl px-4 text-sm font-medium disabled:opacity-50"
          disabled={pending || !input.trim()}
          onClick={() => send()}
          type="button"
        >
          {ar ? "إرسال" : "Send"}
        </button>
        {starter.hint}
      </div>
    </div>
  );
}
