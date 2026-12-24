"use client";

import { useEffect, useRef, useState } from "react";

interface CommandInfo {
  id: string;
  titleAr: string;
  descriptionAr: string;
  minimumRole: string;
  minimumPlatformRole?: string;
  example: string;
  requiresConfiguration: string[];
}

interface Execution {
  phase:
    | "queued"
    | "running"
    | "awaiting_approval"
    | "completed"
    | "cancelled"
    | "failed";
  taskId: string;
  labelAr: string;
  reason?: string;
}

interface Turn {
  id: number;
  command: string;
  ok: boolean;
  message: string;
  execution?: Execution;
  data?: unknown;
}

const PHASE_CLASS: Record<Execution["phase"], string> = {
  queued: "border-muted-foreground/40 text-muted-foreground",
  running: "border-amber-500/50 text-amber-700 dark:text-amber-400",
  awaiting_approval: "border-amber-500/50 text-amber-700 dark:text-amber-400",
  completed: "border-emerald-600/50 text-emerald-700 dark:text-emerald-400",
  cancelled: "border-muted-foreground/40 text-muted-foreground",
  failed: "border-destructive/60 text-destructive",
};

/**
 * Command console: type a sentence, the workspace agent runs one action.
 * The catalogue comes from the server. The API enforces command permissions.
 */
export function AgentCommandConsole() {
  const [catalogue, setCatalogue] = useState<CommandInfo[]>([]);
  const [role, setRole] = useState<string>("member");
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counter = useRef(0);

  useEffect(() => {
    fetch("/api/agent/commands")
      .then((response) =>
        response.ok ? response.json() : Promise.reject(response)
      )
      .then((data: { commands?: CommandInfo[]; role?: string }) => {
        setCatalogue(data.commands ?? []);
        setRole(data.role ?? "member");
      })
      .catch(() => setError("تعذّر تحميل قائمة الأوامر."));
  }, []);

  async function send() {
    const command = input.trim();
    if (!command || busy) {
      return;
    }

    setBusy(true);
    setError(null);
    setInput("");

    try {
      const response = await fetch("/api/agent/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        message?: string;
        execution?: Execution;
        data?: unknown;
      };
      counter.current += 1;
      // A queued task is only a success once its own run says so.
      const accepted = response.ok && data.ok === true;
      const ok = data.execution
        ? data.execution.phase !== "failed" && accepted
        : accepted;
      setTurns((current) => [
        {
          id: counter.current,
          command,
          ok,
          execution: data.execution,
          message:
            data.message ?? (ok ? "تم تنفيذ الأمر." : "تعذّر تنفيذ الأمر."),
          data: data.data,
        },
        ...current,
      ]);
    } catch {
      setError("الأمر ماقدرش يوصل للسيرفر.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">أوامر الوكيل</h1>
        <p className="text-muted-foreground text-sm">
          اكتب أمرًا واحدًا بجملة واحدة. كل أمر ينفّذ إجراءً واحدًا داخل مساحة عملك
          (دورك: {role}).
        </p>
      </header>

      <div className="flex gap-2">
        <input
          aria-label="أمر الوكيل"
          className="focus:ring-ring flex-1 rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus:ring-2"
          disabled={busy}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              send();
            }
          }}
          placeholder="مثال: حالة التكاملات"
          value={input}
        />
        <button
          className="bg-primary text-primary-foreground rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50"
          disabled={busy || !input.trim()}
          onClick={() => {
            send();
          }}
          type="button"
        >
          {busy ? "بيشتغل…" : "نفّذ"}
        </button>
      </div>

      {error ? <p className="text-destructive text-sm">{error}</p> : null}

      {turns.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {turns.map((turn) => (
            <li
              className="bg-card rounded-md border p-3 text-sm"
              key={`${turn.id}-${turn.command}`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">‏{turn.command}</p>
                {turn.execution ? (
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${PHASE_CLASS[turn.execution.phase]}`}
                    data-phase={turn.execution.phase}
                  >
                    {turn.execution.labelAr}
                  </span>
                ) : null}
              </div>
              <p
                className={turn.ok ? "text-sm" : "text-destructive text-sm"}
                style={{ whiteSpace: "pre-wrap" }}
              >
                {turn.message}
              </p>
              {turn.data ? (
                <pre className="bg-muted mt-2 max-h-48 overflow-auto rounded p-2 text-xs">
                  {JSON.stringify(turn.data, null, 2)}
                </pre>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">الأوامر المتاحة</h2>
        <ul className="flex flex-col gap-2">
          {catalogue.map((command) => (
            <li className="rounded-md border p-3 text-sm" key={command.id}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{command.titleAr}</span>
                <code className="text-muted-foreground text-xs">
                  {command.id}
                </code>
              </div>
              <p className="text-muted-foreground">{command.descriptionAr}</p>
              <p className="text-xs">مثال: {command.example}</p>
              {command.minimumPlatformRole === "super_admin" ? (
                <p className="text-muted-foreground text-xs">
                  يتطلب صلاحية المدير الأعلى للمنصة.
                </p>
              ) : null}
              {command.requiresConfiguration.length > 0 ? (
                <p className="text-muted-foreground text-xs">
                  يحتاج إعداد: {command.requiresConfiguration.join(", ")}
                </p>
              ) : null}
              <button
                className="mt-2 self-start rounded border px-2 py-1 text-xs"
                onClick={() => setInput(command.example)}
                type="button"
              >
                جرّب المثال
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
