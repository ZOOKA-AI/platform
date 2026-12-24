"use client";

import { useCallback, useEffect, useState } from "react";

import type { ControlSurface } from "@/lib/admin/control-types";

/**
 * The command center's action surface.
 *
 * Every button here calls `/api/admin/control`, which re-checks the platform grant and writes a
 * PlatformAuditLog row. Nothing is optimistic: the panel shows what the server returned, and a
 * source it could not read keeps its own "unavailable" sentence rather than a plausible number.
 */
const MIN_REASON = 8;

function timeOf(iso: string | null, lang: "ar" | "en"): string {
  if (!iso) {
    return lang === "ar" ? "غير متاح" : "unavailable";
  }
  return new Date(iso).toLocaleString(lang === "ar" ? "ar-AE" : "en-GB", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Asia/Dubai",
  });
}

export function ControlPanel({ lang }: { lang: "ar" | "en" }) {
  const t = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const [surface, setSurface] = useState<ControlSurface | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const [stopReason, setStopReason] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/control", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`read failed (${response.status})`);
    }
    setSurface((await response.json()) as ControlSurface);
  }, []);

  useEffect(() => {
    load().catch((cause: Error) => setError(cause.message));
  }, [load]);

  async function act(key: string, body: Record<string, unknown>, done: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/admin/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        surface?: ControlSurface;
      };
      if (!response.ok) {
        throw new Error(payload.error ?? `failed (${response.status})`);
      }
      if (payload.surface) {
        setSurface(payload.surface);
      } else {
        await load();
      }
      setNotice(done);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "failed");
    } finally {
      setBusy(null);
    }
  }

  const engaged = surface?.emergency.engaged ?? false;

  return (
    <section
      aria-label={t("مركز الإجراءات السريعة", "Quick actions")}
      className="space-y-4"
    >
      {engaged ? (
        <p
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
          role="alert"
        >
          {t(
            "الإيقاف الطارئ مفعّل: تنفيذ الوكلاء متوقف.",
            "Emergency stop is engaged: agent execution is paused."
          )}{" "}
          {surface?.emergency.reason ? (
            <span className="text-rose-200/80">
              ({surface.emergency.reason})
            </span>
          ) : null}
        </p>
      ) : null}

      <div className="rounded-xl border border-white/10 bg-[#0f1726] p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">
            {t("مركز الإجراءات السريعة", "Quick actions")}
          </h2>
          <p className="font-mono text-[10px] text-white/40">
            {t("آخر قراءة", "read")} {timeOf(surface?.readAt ?? null, lang)} ·{" "}
            {surface?.environment ?? "—"}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <button
            className="rounded-lg border border-violet-400/30 bg-violet-500/15 px-3 py-2 text-xs text-violet-100 transition hover:bg-violet-500/25 disabled:opacity-50"
            disabled={busy !== null}
            onClick={() =>
              act(
                "refresh",
                { action: "refresh" },
                t("حُدّثت البيانات.", "Refreshed.")
              )
            }
            type="button"
          >
            {busy === "refresh"
              ? t("جارٍ التحديث…", "Refreshing…")
              : t("تحديث الآن", "Refresh now")}
          </button>

          <button
            className="rounded-lg border border-sky-400/30 bg-sky-500/15 px-3 py-2 text-xs text-sky-100 transition hover:bg-sky-500/25 disabled:opacity-50"
            disabled={busy !== null}
            onClick={() =>
              act(
                "resync",
                { action: "resync" },
                t("أُعيدت المزامنة من المصادر.", "Resynced from sources.")
              )
            }
            type="button"
          >
            {busy === "resync"
              ? t("جارٍ المزامنة…", "Resyncing…")
              : t("إعادة مزامنة", "Resync")}
          </button>

          <button
            className="rounded-lg border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-100 transition hover:bg-rose-500/25 disabled:opacity-50"
            disabled={busy !== null}
            onClick={() =>
              engaged
                ? act(
                    "stop",
                    {
                      action: "emergency_stop",
                      engaged: false,
                      reason: stopReason || "released from the command center",
                    },
                    t("أُطلق الإيقاف.", "Stop released.")
                  )
                : setStopOpen(true)
            }
            type="button"
          >
            {engaged
              ? t("إطلاق الإيقاف", "Release stop")
              : t("إيقاف طارئ", "Emergency stop")}
          </button>

          <a
            className="rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 text-center text-xs text-emerald-100 transition hover:bg-emerald-500/25"
            href="#approvals"
          >
            {t("اعتماد", "Approve")}
          </a>
        </div>

        {stopOpen ? (
          <div className="mt-3 rounded-lg border border-rose-400/30 bg-rose-500/10 p-3">
            <p className="text-xs text-rose-100">
              {t(
                "الإيقاف يمنع تنفيذ الوكلاء فورًا. اكتب السبب (8 أحرف على الأقل) للتأكيد.",
                "This pauses agent execution immediately. Type a reason (8+ characters) to confirm."
              )}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white outline-none focus:border-rose-400/60"
                onChange={(event) => setStopReason(event.target.value)}
                placeholder={t("سبب الإيقاف", "Reason for stopping")}
                value={stopReason}
              />
              <button
                className="rounded-lg bg-rose-500 px-3 py-2 text-xs font-medium text-white disabled:opacity-40"
                disabled={
                  stopReason.trim().length < MIN_REASON || busy !== null
                }
                onClick={async () => {
                  await act(
                    "stop",
                    {
                      action: "emergency_stop",
                      engaged: true,
                      reason: stopReason.trim(),
                    },
                    t("فُعّل الإيقاف الطارئ.", "Emergency stop engaged.")
                  );
                  setStopOpen(false);
                }}
                type="button"
              >
                {t("تأكيد الإيقاف", "Confirm stop")}
              </button>
              <button
                className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/70"
                onClick={() => setStopOpen(false)}
                type="button"
              >
                {t("إلغاء", "Cancel")}
              </button>
            </div>
          </div>
        ) : null}

        {notice ? (
          <p className="mt-2 text-[11px] text-emerald-300">{notice}</p>
        ) : null}
        {error ? (
          <p className="mt-2 text-[11px] text-rose-300" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0f1726] p-3">
        <h2 className="mb-2 text-sm font-semibold text-white">
          {t("سجل الأحداث الأخيرة", "Recent events")}
        </h2>
        {surface && surface.events.length === 0 ? (
          <p className="text-xs text-white/50">
            {t("لا أحداث مسجلة بعد.", "No events recorded yet.")}
          </p>
        ) : null}
        <ul className="divide-y divide-white/5">
          {(surface?.events ?? []).map((event) => (
            <li
              className="flex flex-wrap items-baseline gap-2 py-1.5 text-[11px]"
              key={event.id}
            >
              <span className="font-mono text-white/70">{event.action}</span>
              <span
                className={
                  event.outcome === "success"
                    ? "text-emerald-300/80"
                    : event.outcome === "refused"
                      ? "text-amber-300/80"
                      : "text-rose-300/80"
                }
              >
                {event.outcome}
              </span>
              {event.target ? (
                <span className="font-mono text-white/35">{event.target}</span>
              ) : null}
              <span className="ms-auto font-mono text-white/35">
                {timeOf(event.createdAt, lang)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
