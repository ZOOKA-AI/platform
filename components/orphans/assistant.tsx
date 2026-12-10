"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { sourceRecord, SourceCard } from "./source-card";
import {
  requestOrphans,
  trustedOrphansParent,
  type PublicOrphansBinding,
} from "@/lib/orphans/widget-transport";

const row = z.object({ label: z.string(), value: z.string() });
const approval = z.object({
  type: z.literal("approval"),
  approvalId: z.uuid(),
  title: z.string(),
  description: z.string(),
  details: z.array(row).optional(),
});
const item = z.discriminatedUnion("type", [
  z.object({ type: z.literal("source"), record: sourceRecord }),
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("user"), text: z.string() }),
  approval,
  z.object({
    type: z.literal("result"),
    card: z.object({ title: z.string(), items: z.array(row) }),
  }),
]);
const streamedEvent = z.discriminatedUnion("type", [
  ...item.options,
  z.object({ type: z.literal("history"), events: z.array(item) }),
  z.object({ type: z.literal("status"), text: z.string() }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), text: z.string() }),
]);
type Item = z.infer<typeof item>;
type Command =
  | {
      action: "source";
      source: { provider: string; id: string; language: string };
    }
  | { action: "message"; text: string }
  | {
      action: "tool";
      tool: "query_supabase_records";
      input: { table: "bookings" | "services" };
    }
  | { action: "history" }
  | { action: "decision"; approvalId: string; approved: boolean };

const storageKey = "zooka:orphansservice:session:v1";
const previousKey = "zooka:orphansservice:previous:v1";
const primary = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";
export function OrphansAssistant({
  binding,
}: {
  binding: PublicOrphansBinding;
}) {
  const [ar, setAr] = useState(true);
  const [connected, setConnected] = useState(false);
  const [previousSession, setPreviousSession] = useState<string | null>(null);
  const [events, setEvents] = useState<Item[]>([]);
  const [incoming, setIncoming] = useState<Item[]>([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<
    "sign_in" | "unavailable" | "interrupted" | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [question, setQuestion] = useState("");
  const [provider, setProvider] = useState("quranenc");
  const [sourceId, setSourceId] = useState("");
  const [language, setLanguage] = useState("en");
  const active = useRef<AbortController | null>(null);
  const session = useRef("");
  async function run(command: Command) {
    if (active.current || !session.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(null);
    setStatus("");
    let updates: Item[] = [];
    let history = false;
    let sourceSeen = false;
    try {
      await requestOrphans(
        { sessionId: session.current, ...command },
        (raw) => {
          const event = streamedEvent.parse(raw);
          if (event.type === "status") setStatus(event.text);
          else if (event.type === "history") {
            updates = event.events;
            history = true;
          } else if (event.type === "error") throw new Error("unavailable");
          else if (
            event.type !== "done" &&
            !(command.action === "source" && event.type === "text")
          ) {
            if (event.type === "source") sourceSeen = true;
            updates.push(event);
            setIncoming([...updates]);
          }
        },
        controller.signal,
        binding
      );
      if (controller.signal.aborted) return;
      if (
        (command.action === "history" && !history) ||
        (command.action === "source" && !sourceSeen)
      )
        throw new Error("unavailable");
      if (
        command.action === "message" &&
        !updates.some((event) => event.type === "user")
      )
        updates.unshift({ type: "user", text: command.text });
      setEvents((previous) =>
        history
          ? updates
          : [
              ...previous.filter(
                (event) =>
                  !(
                    command.action === "decision" &&
                    event.type === "approval" &&
                    event.approvalId === command.approvalId
                  )
              ),
              ...updates,
            ]
      );
      setReady(true);
      if (command.action === "message") setQuestion("");
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error && cause.message === "sign_in"
            ? "sign_in"
            : "unavailable"
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setIncoming([]);
        setBusy(false);
        setStatus("");
      }
    }
  }
  useEffect(() => {
    if (!trustedOrphansParent(binding)) return;
    setConnected(true);
    let id = crypto.randomUUID();
    try {
      const stored = sessionStorage.getItem(storageKey);
      const previous = sessionStorage.getItem(previousKey);
      if (previous && z.uuid().safeParse(previous).success)
        setPreviousSession(previous);
      if (stored && z.uuid().safeParse(stored).success)
        id = stored as typeof id;
      else sessionStorage.setItem(storageKey, id);
    } catch {
      /* Embedded browsers can disable storage. The session lasts for this page. */
    }
    session.current = id;
    void run({ action: "history" });
    return () => {
      active.current?.abort();
      active.current = null;
      session.current = "";
    };
  }, [binding]);
  function switchConversation(nextId: string) {
    if (active.current || !connected) return;
    const old = session.current;
    session.current = nextId;
    setPreviousSession(old);
    try {
      sessionStorage.setItem(storageKey, nextId);
      sessionStorage.setItem(previousKey, old);
    } catch {
      /* In-memory session switching still works with storage disabled. */
    }
    setEvents([]);
    setIncoming([]);
    setError(null);
    setReady(false);
    setQuestion("");
    void run({ action: "history" });
  }
  function submit() {
    if (question.trim()) void run({ action: "message", text: question.trim() });
  }
  const unavailable = busy || !ready;
  const sourcePattern =
    provider === "quranenc"
      ? /^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$/
      : /^[1-9][0-9]{0,9}$/;
  const validSource = sourcePattern.test(sourceId.trim());
  function readSource() {
    if (!unavailable && validSource)
      void run({
        action: "source",
        source: { provider, id: sourceId.trim(), language },
      });
  }
  return (
    <main
      lang={ar ? "ar" : "en"}
      dir={ar ? "rtl" : "ltr"}
      className="mx-auto max-w-3xl space-y-4 bg-background p-4 text-foreground"
    >
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-lg font-semibold">
          {ar ? "مساعد خدمة الأيتام" : "Orphans Service assistant"}
        </h1>
        <button
          type="button"
          className="text-sm underline"
          onClick={() => setAr(!ar)}
        >
          {ar ? "English" : "العربية"}
        </button>
      </header>
      {!connected ? (
        <p>
          {ar
            ? "افتح المساعد من بوابة ذكر."
            : "Open the assistant from the Zekr service portal."}{" "}
          <a
            className="underline"
            href={
              binding ? binding.portalOrigin + "/OrphansService" : undefined
            }
          >
            {ar ? "بوابة ذكر" : "Zekr portal"}
          </a>
        </p>
      ) : (
        <>
          <nav
            className="flex flex-wrap gap-3 text-sm"
            aria-label={ar ? "المحادثات" : "Conversations"}
          >
            <button
              type="button"
              disabled={busy}
              className="underline"
              onClick={() => switchConversation(crypto.randomUUID())}
            >
              {ar ? "محادثة جديدة" : "New conversation"}
            </button>
            {previousSession && (
              <button
                type="button"
                disabled={busy}
                className="underline"
                onClick={() => switchConversation(previousSession)}
              >
                {ar ? "المحادثة السابقة" : "Previous conversation"}
              </button>
            )}
          </nav>
          <div
            className="space-y-3"
            aria-label={ar ? "المحادثة" : "Conversation"}
          >
            {[...events, ...incoming].map((event, index) => {
              if (event.type === "source")
                return (
                  <SourceCard
                    key={index}
                    record={event.record}
                    ar={ar}
                    binding={binding}
                  />
                );
              if (event.type === "user")
                return (
                  <section
                    key={index}
                    className="ms-auto w-fit max-w-full rounded-lg bg-muted p-3"
                  >
                    <h3 className="text-xs text-muted-foreground">
                      {ar ? "أنت" : "You"}
                    </h3>
                    <p className="whitespace-pre-wrap break-words" dir="auto">
                      {event.text}
                    </p>
                  </section>
                );
              if (event.type === "text")
                return (
                  <p
                    key={index}
                    className="whitespace-pre-wrap break-words"
                    dir="auto"
                  >
                    {event.text}
                  </p>
                );
              if (event.type === "result")
                return (
                  <section key={index} className="rounded-lg border p-3">
                    <h2 className="font-semibold" dir="auto">
                      {event.card.title}
                    </h2>
                    <dl>
                      {event.card.items.map(({ label, value }, i) => (
                        <div
                          key={i}
                          className="flex flex-wrap gap-2 border-b py-1"
                        >
                          <dt dir="auto">{label}</dt>
                          <dd
                            className="whitespace-pre-wrap break-words"
                            dir="auto"
                          >
                            {value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                );
              return (
                <section
                  className="space-y-2 rounded-lg border p-3"
                  key={event.approvalId}
                >
                  <h2 className="font-semibold" dir="auto">
                    {event.title}
                  </h2>
                  {event.details?.length ? (
                    <dl className="divide-y">
                      {event.details.map(({ label, value }, i) => (
                        <div
                          key={i}
                          className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-1"
                        >
                          <dt dir="auto">{label}</dt>
                          <dd
                            className="whitespace-pre-wrap break-words"
                            dir="auto"
                          >
                            {value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="whitespace-pre-wrap break-words" dir="auto">
                      {event.description}
                    </p>
                  )}
                  <div className="flex gap-2">
                    {[true, false].map((approved) => (
                      <button
                        key={String(approved)}
                        className={primary}
                        disabled={unavailable}
                        type="button"
                        onClick={() =>
                          run({
                            action: "decision",
                            approvalId: event.approvalId,
                            approved,
                          })
                        }
                      >
                        {approved
                          ? ar
                            ? "موافقة وتنفيذ"
                            : "Approve and run"
                          : ar
                            ? "رفض"
                            : "Decline"}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
          {busy && (
            <div
              className="inline-flex rounded-full bg-muted px-3 py-1 text-sm"
              role="status"
            >
              {status || (ar ? "جارٍ العمل…" : "Working…")}
            </div>
          )}
          {error && (
            <div role="alert" className="space-x-2 text-sm">
              {error === "sign_in"
                ? ar
                  ? "سجّل الدخول إلى ذكر ثم أعد المحاولة."
                  : "Sign in to Zekr, then retry."
                : ar
                  ? "تعذّر تأكيد النتيجة. يمكنك تحديث السجل."
                  : "The outcome could not be confirmed. Refresh the history to check."}{" "}
              <button
                disabled={busy}
                className="underline"
                onClick={() => run({ action: "history" })}
                type="button"
              >
                {ar ? "تحديث السجل" : "Refresh history"}
              </button>
            </div>
          )}
          <div className="space-y-2">
            <label className="block font-medium" htmlFor="orphans-question">
              {ar ? "كيف يمكننا مساعدتك؟" : "How can we help?"}
            </label>
            <textarea
              className="w-full rounded border bg-background p-2"
              disabled={unavailable}
              id="orphans-question"
              maxLength={2000}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button
              className={primary}
              disabled={unavailable || !question.trim()}
              type="button"
              onClick={submit}
            >
              {ar ? "إرسال" : "Send"}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["bookings", "services"] as const).map((table) => (
              <button
                type="button"
                className={primary}
                key={table}
                disabled={unavailable}
                onClick={() =>
                  run({
                    action: "tool",
                    tool: "query_supabase_records",
                    input: { table },
                  })
                }
              >
                {table === "bookings"
                  ? ar
                    ? "حجوزاتي"
                    : "My bookings"
                  : ar
                    ? "الخدمات المتاحة"
                    : "Available services"}
              </button>
            ))}
          </div>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer font-medium">
              {ar ? "قراءة مصدر ديني موثّق" : "Read a verified religious source"}
            </summary>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label>
                {ar ? "المصدر" : "Source"}
                <select
                  className="block rounded border bg-background p-2"
                  aria-label={ar ? "المصدر" : "Source"}
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value);
                    setSourceId("");
                    if (e.target.value === "quranenc" && language === "ar")
                      setLanguage("en");
                  }}
                >
                  <option value="quranenc">QuranEnc</option>
                  <option value="hadeethenc">HadeethEnc</option>
                </select>
              </label>
              <label>
                {provider === "quranenc"
                  ? ar
                    ? "السورة:الآية"
                    : "Surah:ayah"
                  : ar
                    ? "رقم الحديث"
                    : "Hadith ID"}
                <input
                  className="block max-w-32 rounded border bg-background p-2"
                  required
                  pattern={
                    provider === "quranenc"
                      ? "[1-9][0-9]{0,2}:[1-9][0-9]{0,2}"
                      : "[1-9][0-9]{0,9}"
                  }
                  placeholder={provider === "quranenc" ? "1:1" : "2962"}
                  dir="ltr"
                  value={sourceId}
                  onChange={(e) => setSourceId(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") readSource();
                  }}
                />
              </label>
              <label>
                {ar ? "اللغة" : "Language"}
                <select
                  className="block rounded border bg-background p-2"
                  aria-label={ar ? "اللغة" : "Language"}
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {provider !== "quranenc" && (
                    <option value="ar">العربية</option>
                  )}
                  <option value="en">English</option>
                  <option value="es">Español</option>
                  <option value="fr">Français</option>
                </select>
              </label>
              <button
                disabled={unavailable || !validSource}
                className={primary}
                type="button"
                onClick={readSource}
              >
                {ar ? "عرض النص" : "View source"}
              </button>
            </div>
          </details>
        </>
      )}
    </main>
  );
}
