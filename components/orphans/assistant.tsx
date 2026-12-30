"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { keyedItems } from "@/components/ui/keyed-items";
import {
  sourceOutcome,
  sourceOutcomeLabel,
} from "@/lib/orphans/source-outcome";
import {
  type PublicOrphansBinding,
  requestOrphans,
  trustedOrphansParent,
} from "@/lib/orphans/widget-transport";
import { SourceCard, sourceRecord } from "./source-card";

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
  sourceOutcome,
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
]);
export type OrphansTranscriptItem = z.infer<typeof item>;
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

export async function streamOrphansReply(
  sessionId: string,
  command: Command,
  binding: PublicOrphansBinding,
  signal: AbortSignal,
  setEvents: (
    update: (previous: OrphansTranscriptItem[]) => OrphansTranscriptItem[]
  ) => void,
  setStatus: (text: string) => void
) {
  let receivedHistory = false;
  let sourceSeen = false;
  let receivedItem = false;
  await requestOrphans(
    { sessionId, ...command },
    (raw) => {
      const event = streamedEvent.parse(raw);
      if (event.type === "status") {
        setStatus(event.text);
      } else if (event.type === "history") {
        if (command.action !== "history") {
          throw new Error("invalid_stream");
        }
        receivedHistory = true;
        setEvents(() => event.events);
      } else if (
        event.type !== "done" &&
        !(command.action === "source" && event.type === "text")
      ) {
        if (command.action === "history") {
          throw new Error("invalid_stream");
        }
        if (event.type === "source" || event.type === "source_outcome") {
          sourceSeen = true;
        }
        // The server emits each item after persisting it. Later stream faults
        // must not roll back cards the user could already reopen from history.
        const first = !receivedItem;
        receivedItem = true;
        const user: OrphansTranscriptItem[] =
          first && command.action === "message" && event.type !== "user"
            ? [{ type: "user", text: command.text }]
            : [];
        setEvents((previous) => [
          ...(first && command.action === "decision"
            ? previous.filter(
                (prior) =>
                  prior.type !== "approval" ||
                  prior.approvalId !== command.approvalId
              )
            : previous),
          ...user,
          event,
        ]);
      }
    },
    signal,
    binding
  );
  if (signal.aborted) {
    return;
  }
  if (
    (command.action === "history" && !receivedHistory) ||
    (command.action === "source" && !sourceSeen)
  ) {
    throw new Error("unavailable");
  }
  if (command.action === "message" && !receivedItem) {
    setEvents((previous) => [
      ...previous,
      { type: "user", text: command.text },
    ]);
  }
}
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
  const [events, setEvents] = useState<OrphansTranscriptItem[]>([]);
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
  const run = useCallback(
    async (command: Command) => {
      if (active.current || !session.current) {
        return;
      }
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      setError(null);
      setStatus("");
      try {
        await streamOrphansReply(
          session.current,
          command,
          binding,
          controller.signal,
          setEvents,
          setStatus
        );
        if (controller.signal.aborted) {
          return;
        }
        setReady(true);
        if (command.action === "message") {
          setQuestion("");
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error && cause.message === "sign_in"
              ? "sign_in"
              : "unavailable"
          );
        }
      } finally {
        if (active.current === controller) {
          active.current = null;
          setBusy(false);
          setStatus("");
        }
      }
    },
    [binding]
  );
  useEffect(() => {
    if (!trustedOrphansParent(binding)) {
      return;
    }
    setConnected(true);
    let id = crypto.randomUUID();
    try {
      const stored = sessionStorage.getItem(storageKey);
      const previous = sessionStorage.getItem(previousKey);
      if (previous && z.uuid().safeParse(previous).success) {
        setPreviousSession(previous);
      }
      if (stored && z.uuid().safeParse(stored).success) {
        id = stored as typeof id;
      } else {
        sessionStorage.setItem(storageKey, id);
      }
    } catch {
      /* Embedded browsers can disable storage. The session lasts for this page. */
    }
    session.current = id;
    run({ action: "history" });
    return () => {
      active.current?.abort();
      active.current = null;
      session.current = "";
    };
  }, [binding, run]);
  function switchConversation(nextId: string) {
    if (active.current || !connected) {
      return;
    }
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
    setError(null);
    setReady(false);
    setQuestion("");
    run({ action: "history" });
  }
  function submit() {
    if (question.trim()) {
      run({ action: "message", text: question.trim() });
    }
  }
  const unavailable = busy || !ready;
  const sourcePattern =
    provider === "quranenc"
      ? /^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$/
      : /^[1-9][0-9]{0,9}$/;
  const validSource = sourcePattern.test(sourceId.trim());
  function readSource() {
    if (!unavailable && validSource) {
      run({
        action: "source",
        source: { provider, id: sourceId.trim(), language },
      });
    }
  }
  return (
    <main
      className="bg-background text-foreground mx-auto max-w-3xl space-y-4 p-4"
      dir={ar ? "rtl" : "ltr"}
      lang={ar ? "ar" : "en"}
    >
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-lg font-semibold">
          {ar ? "مساعد خدمة الأيتام" : "Orphans Service assistant"}
        </h1>
        <button
          className="text-sm underline"
          onClick={() => setAr(!ar)}
          type="button"
        >
          {ar ? "English" : "العربية"}
        </button>
      </header>
      {connected ? (
        <>
          <nav
            aria-label={ar ? "المحادثات" : "Conversations"}
            className="flex flex-wrap gap-3 text-sm"
          >
            <button
              className="underline"
              disabled={busy}
              onClick={() => switchConversation(crypto.randomUUID())}
              type="button"
            >
              {ar ? "محادثة جديدة" : "New conversation"}
            </button>
            {previousSession && (
              <button
                className="underline"
                disabled={busy}
                onClick={() => switchConversation(previousSession)}
                type="button"
              >
                {ar ? "المحادثة السابقة" : "Previous conversation"}
              </button>
            )}
          </nav>
          <section
            aria-label={ar ? "المحادثة" : "Conversation"}
            className="space-y-3"
          >
            {keyedItems(events, (event) => {
              if (event.type === "source") {
                return JSON.stringify([
                  event.type,
                  event.record.sourceUrl,
                  event.record.language,
                ]);
              }
              if (event.type === "approval") {
                return event.approvalId;
              }
              return JSON.stringify(event);
            }).map(({ item: event, key }) => {
              if (event.type === "source") {
                return (
                  <SourceCard
                    ar={ar}
                    binding={binding}
                    key={key}
                    record={event.record}
                  />
                );
              }
              if (event.type === "source_outcome") {
                return (
                  <p dir="auto" key={key}>
                    {sourceOutcomeLabel(event.reason, ar)}{" "}
                    <bdi>
                      {event.provider} · {event.id} · {event.language}
                    </bdi>
                  </p>
                );
              }
              if (event.type === "user") {
                return (
                  <section
                    className="bg-muted ms-auto w-fit max-w-full rounded-lg p-3"
                    key={key}
                  >
                    <h3 className="text-muted-foreground text-xs">
                      {ar ? "أنت" : "You"}
                    </h3>
                    <p className="break-words whitespace-pre-wrap" dir="auto">
                      {event.text}
                    </p>
                  </section>
                );
              }
              if (event.type === "text") {
                return (
                  <p
                    className="break-words whitespace-pre-wrap"
                    dir="auto"
                    key={key}
                  >
                    {event.text}
                  </p>
                );
              }
              if (event.type === "result") {
                return (
                  <section className="rounded-lg border p-3" key={key}>
                    <h2 className="font-semibold" dir="auto">
                      {event.card.title}
                    </h2>
                    <dl>
                      {keyedItems(event.card.items, ({ label }) => label).map(
                        ({ item: { label, value }, key }) => (
                          <div
                            className="flex flex-wrap gap-2 border-b py-1"
                            key={key}
                          >
                            <dt dir="auto">{label}</dt>
                            <dd
                              className="break-words whitespace-pre-wrap"
                              dir="auto"
                            >
                              {value}
                            </dd>
                          </div>
                        )
                      )}
                    </dl>
                  </section>
                );
              }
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
                      {keyedItems(event.details, ({ label }) => label).map(
                        ({ item: { label, value }, key }) => (
                          <div
                            className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-1"
                            key={key}
                          >
                            <dt dir="auto">{label}</dt>
                            <dd
                              className="break-words whitespace-pre-wrap"
                              dir="auto"
                            >
                              {value}
                            </dd>
                          </div>
                        )
                      )}
                    </dl>
                  ) : (
                    <p className="break-words whitespace-pre-wrap" dir="auto">
                      {event.description}
                    </p>
                  )}
                  <div className="flex gap-2">
                    {[true, false].map((approved) => (
                      <button
                        className={primary}
                        disabled={unavailable}
                        key={String(approved)}
                        onClick={() =>
                          run({
                            action: "decision",
                            approvalId: event.approvalId,
                            approved,
                          })
                        }
                        type="button"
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
          </section>
          {busy && (
            <div
              className="bg-muted inline-flex rounded-full px-3 py-1 text-sm"
              role="status"
            >
              {status || (ar ? "جارٍ العمل…" : "Working…")}
            </div>
          )}
          {error && (
            <div className="space-x-2 text-sm" role="alert">
              {error === "sign_in"
                ? ar
                  ? "سجّل الدخول إلى ذكر ثم أعد المحاولة."
                  : "Sign in to Zekr, then retry."
                : ar
                  ? "تعذّر تأكيد النتيجة. يمكنك تحديث السجل."
                  : "The outcome could not be confirmed. Refresh the history to check."}{" "}
              <button
                className="underline"
                disabled={busy}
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
              className="bg-background w-full rounded border p-2"
              disabled={unavailable}
              id="orphans-question"
              maxLength={2000}
              onChange={(e) => setQuestion(e.target.value)}
              value={question}
            />
            <button
              className={primary}
              disabled={unavailable || !question.trim()}
              onClick={submit}
              type="button"
            >
              {ar ? "إرسال" : "Send"}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["bookings", "services"] as const).map((table) => (
              <button
                className={primary}
                disabled={unavailable}
                key={table}
                onClick={() =>
                  run({
                    action: "tool",
                    tool: "query_supabase_records",
                    input: { table },
                  })
                }
                type="button"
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
                  aria-label={ar ? "المصدر" : "Source"}
                  className="bg-background block rounded border p-2"
                  onChange={(e) => {
                    setProvider(e.target.value);
                    setSourceId("");
                    if (e.target.value === "quranenc" && language === "ar") {
                      setLanguage("en");
                    }
                  }}
                  value={provider}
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
                  className="bg-background block max-w-32 rounded border p-2"
                  dir="ltr"
                  onChange={(e) => setSourceId(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      readSource();
                    }
                  }}
                  pattern={
                    provider === "quranenc"
                      ? "[1-9][0-9]{0,2}:[1-9][0-9]{0,2}"
                      : "[1-9][0-9]{0,9}"
                  }
                  placeholder={provider === "quranenc" ? "1:1" : "2962"}
                  required
                  value={sourceId}
                />
              </label>
              <label>
                {ar ? "اللغة" : "Language"}
                <select
                  aria-label={ar ? "اللغة" : "Language"}
                  className="bg-background block rounded border p-2"
                  onChange={(e) => setLanguage(e.target.value)}
                  value={language}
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
                className={primary}
                disabled={unavailable || !validSource}
                onClick={readSource}
                type="button"
              >
                {ar ? "عرض النص" : "View source"}
              </button>
            </div>
          </details>
        </>
      ) : (
        <p>
          {ar
            ? "افتح المساعد من بوابة ذكر."
            : "Open the assistant from the Zekr service portal."}{" "}
          <a
            className="underline"
            href={
              binding ? `${binding.portalOrigin}/OrphansService` : undefined
            }
          >
            {ar ? "بوابة ذكر" : "Zekr portal"}
          </a>
        </p>
      )}
    </main>
  );
}
