"use client";

import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import { Response } from "@/components/elements/response";

type Source = { title: string; url: string };
type Turn = { role: "user" | "assistant"; content: string; sources?: Source[] };

type Props = {
  plan: string;
  used: number;
  limit: number;
};

export function AgentConsole({ plan, used, limit }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [exportFormat, setExportFormat] = useState("");
  const [pending, setPending] = useState(false);
  const [usedNow, setUsedNow] = useState(used);
  const [error, setError] = useState<string | null>(null);
  const exportAttempt = useRef<{ message: string; format: string; key: string } | null>(null);
  const sending = useRef(false);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [turns, pending]);

  async function send() {
    const message = input.trim();
    if (!message || sending.current) {
      return;
    }
    sending.current = true;
    const previous = exportAttempt.current;
    const retrying = Boolean(exportFormat && previous?.message === message && previous.format === exportFormat);
    const attempt = exportFormat
      ? (retrying && previous ? previous : { message, format: exportFormat, key: crypto.randomUUID() })
      : null;
    exportAttempt.current = attempt;
    setError(null);
    setInput("");
    if (!retrying) {
      setTurns((prev) => [...prev, { role: "user", content: message }]);
    }
    setPending(true);

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(attempt ? { "idempotency-key": attempt.key } : {}),
        },
        body: JSON.stringify({ message, exportFormat: exportFormat || undefined }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        reply?: string;
        sources?: Source[];
        error?: string;
        used?: number;
        limit?: number;
        plan?: string;
      };

      if (attempt && (data.error === "agent_export_in_progress" || response.status >= 500 || (response.ok && !data.reply))) {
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
          role: "assistant",
          content: data.reply as string,
          sources: Array.isArray(data.sources) ? data.sources.slice(0, 5) : [],
        },
      ]);
      if (typeof data.used === "number") {
        setUsedNow(data.used);
      }
    } catch {
      if (attempt) setInput((current) => current || message);
      setError("تعذر الاتصال. تحقّق من الشبكة وجرّب مرة أخرى.");
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div>
          <p className="text-sm text-muted-foreground">الوكيل التنفيذي</p>
          <p className="text-lg font-semibold">
            {usedNow} / {limit} تشغيل — خطة {plan}
          </p>
        </div>
        <Link
          className="rounded-lg border px-3 py-1.5 text-sm hover:bg-accent"
          href="/workspace/billing"
        >
          إدارة الخطة
        </Link>
      </div>

      <div
        ref={scroller}
        className="min-h-[320px] flex-1 space-y-3 overflow-y-auto rounded-xl border p-4"
      >
        {turns.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            اكتب مهمتك: «لخّص آخر رسائل العملاء»، «جهّز خطة محتوى الأسبوع»، أو «ابحث عن
            منافس في الشارقة».
          </p>
        ) : null}
        {turns.map((turn, index) =>
          turn.role === "user" ? (
            <div
              className="ms-auto max-w-[85%] whitespace-pre-wrap rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground"
              key={`${turn.role}-${index}`}
            >
              {turn.content}
            </div>
          ) : (
            <div
              className="me-auto max-w-[85%] rounded-xl border bg-card px-3 py-2 text-sm"
              data-testid="agent-reply"
              key={`${turn.role}-${index}`}
            >
              <Response>{turn.content}</Response>
              {turn.sources && turn.sources.length > 0 ? (
                <ol className="mt-2 flex flex-col gap-1 border-t pt-2 text-xs text-muted-foreground">
                  {turn.sources.map((source, sourceIndex) => (
                    <li key={source.url}>
                      [{sourceIndex + 1}]{" "}
                      <a
                        className="underline hover:text-foreground"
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
          <p className="me-auto rounded-xl border bg-card px-3 py-2 text-sm text-muted-foreground">
            الوكيل يعمل…
          </p>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <select aria-label="صيغة الرد" className="rounded-xl border px-2 text-sm" value={exportFormat} onChange={(event) => setExportFormat(event.target.value)}>
          <option value="">رد نصي</option>
          <option value="pdf">PDF</option>
          <option value="docx">Word</option>
          <option value="xlsx">Excel</option>
        </select>
        <textarea
          className="min-h-[44px] flex-1 resize-none rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
          placeholder="اكتب رسالتك… (Enter للإرسال)"
          rows={1}
          value={input}
        />
        <button
          className="rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
          disabled={pending || !input.trim()}
          onClick={send}
          type="button"
        >
          إرسال
        </button>
      </div>
    </div>
  );
}
