"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The customer's browser panel.
 *
 * Arabic first and honest by construction: the frame shown is fetched from the running browser at
 * that moment, and when there is no running browser the panel says so rather than showing the last
 * picture. Every button calls the server and reports the server's answer, including refusals.
 */

interface Session {
  id: string;
  status: string;
  controlHolder: string;
  currentUrl: string | null;
  currentTitle: string | null;
  startUrl: string | null;
  lastError: string | null;
  stepCount: number;
  createdAt: string;
  expiresAt: string;
}

interface EventRow {
  id: string;
  seq: number;
  kind: string;
  actor: string;
  createdAt: string;
}
interface EvidenceRow {
  id: string;
  label: string;
  url: string | null;
  createdAt: string;
  bytes: number;
}
interface RuntimeInfo {
  live: boolean;
  broken?: boolean;
  crashedReason?: string | null;
  engine: string | null;
}
interface ApprovalRow {
  id: string;
  reason: string;
  status: string;
  taskId: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  created: "جاهزة للبدء",
  starting: "تُفتح",
  ready: "المتصفح مفتوح",
  running: "يعمل",
  paused: "متوقف مؤقتًا",
  taken_over: "بيدك الآن",
  stopping: "يُغلق",
  stopped: "مغلق",
  expired: "انتهت",
  failed: "فشل",
};

const CONTROL_LABELS: Record<string, string> = {
  pause: "إيقاف مؤقت",
  resume: "متابعة",
  take_over: "تولّي التحكم",
  return_control: "إعادة للوكيل",
  stop: "إنهاء الجلسة",
};

const ACTIONABLE: Record<string, string[]> = {
  created: ["start"],
  failed: ["start"],
  ready: ["pause", "take_over", "stop"],
  running: ["pause", "take_over", "stop"],
  paused: ["resume", "take_over", "stop"],
  taken_over: ["return_control", "stop"],
};

async function call<T>(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; data: T }> {
  const response = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = (await response.json().catch(() => ({}))) as T;
  return { ok: response.ok, data };
}

// Initial viewport in lib/browser/runtime.ts. A resumed browser may use a
// different size, so click coordinates always use the current frame's pixels.
const FRAME_WIDTH = 1366;
const FRAME_HEIGHT = 900;
interface Point {
  x: number;
  y: number;
}
interface FrameCursor extends Point {
  width: number;
  height: number;
}

function LiveFrame({
  controlled,
  src,
  onClickPoint,
  onLoad,
  onError,
}: {
  controlled: boolean;
  src: string;
  onClickPoint: (point: Point) => void;
  onLoad: () => void;
  onError: () => void;
}) {
  const frame = useRef<HTMLImageElement>(null);
  const [cursor, setCursor] = useState<FrameCursor | null>(null);
  return (
    <button
      aria-label={
        controlled
          ? "لقطة حية من المتصفح. حرّك المؤشر بالأسهم ثم اضغط إدخال للنقر."
          : "لقطة حية من المتصفح. تولَّ التحكم أولًا."
      }
      className="relative block w-full rounded border-0 bg-transparent p-0"
      onBlur={() => setCursor(null)}
      onClick={(event) => {
        const image = frame.current;
        if (!image?.naturalWidth || !image.naturalHeight) {
          return;
        }
        if (event.detail === 0) {
          // Keyboard activation has no pointer coordinates. Require explicit
          // selection before sending any action to the remote session.
          if (cursor && controlled) {
            if (
              cursor.width === image.naturalWidth &&
              cursor.height === image.naturalHeight
            ) {
              onClickPoint({ x: cursor.x, y: cursor.y });
            } else {
              setCursor(null);
            }
          } else if (controlled) {
            setCursor({
              width: image.naturalWidth,
              height: image.naturalHeight,
              x: Math.floor(image.naturalWidth / 2),
              y: Math.floor(image.naturalHeight / 2),
            });
          }
          return;
        }
        setCursor(null);
        const box = image.getBoundingClientRect();
        if (!box.width || !box.height) {
          return;
        }
        onClickPoint({
          x: Math.min(
            image.naturalWidth - 1,
            Math.max(
              0,
              Math.round(
                ((event.clientX - box.left) * image.naturalWidth) / box.width
              )
            )
          ),
          y: Math.min(
            image.naturalHeight - 1,
            Math.max(
              0,
              Math.round(
                ((event.clientY - box.top) * image.naturalHeight) / box.height
              )
            )
          ),
        });
      }}
      onErrorCapture={onError}
      onKeyDown={(event) => {
        const image = frame.current;
        if (event.key === "Escape") {
          setCursor(null);
          return;
        }
        if (
          !controlled ||
          !image?.naturalWidth ||
          !image.naturalHeight ||
          !event.key.startsWith("Arrow")
        ) {
          return;
        }
        event.preventDefault();
        const delta = event.shiftKey ? 20 : 1;
        const dx =
          event.key === "ArrowLeft"
            ? -delta
            : event.key === "ArrowRight"
              ? delta
              : 0;
        const dy =
          event.key === "ArrowUp"
            ? -delta
            : event.key === "ArrowDown"
              ? delta
              : 0;
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        setCursor((previous) => ({
          width,
          height,
          x: Math.min(
            width - 1,
            Math.max(0, (previous?.x ?? Math.floor(width / 2)) + dx)
          ),
          y: Math.min(
            height - 1,
            Math.max(0, (previous?.y ?? Math.floor(height / 2)) + dy)
          ),
        }));
      }}
      onLoadCapture={onLoad}
      style={{ cursor: controlled ? "crosshair" : "default" }}
      type="button"
    >
      {/* Native loading keeps frame polling serialized, including failed requests. */}
      <picture>
        <img
          alt="لقطة حية من المتصفح"
          className="h-auto w-full rounded"
          data-testid="browser-live-frame"
          height={FRAME_HEIGHT}
          ref={frame}
          src={src}
          width={FRAME_WIDTH}
        />
      </picture>
      {controlled && cursor ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-2 ring-black"
          style={{
            left: `${(cursor.x / cursor.width) * 100}%`,
            top: `${(cursor.y / cursor.height) * 100}%`,
          }}
        />
      ) : null}
    </button>
  );
}

export function BrowserConsole({
  initialUrl = "",
  canManage,
  displayedOrganizationId,
}: {
  initialUrl?: string;
  canManage: boolean;
  displayedOrganizationId: string;
}) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loadedDetail, setDetail] = useState<{
    session: Session;
    events: EventRow[];
    evidence: EvidenceRow[];
    runtime: RuntimeInfo;
  } | null>(null);
  // Never show a frame or offer input for one session while targeting another.
  const detail = loadedDetail?.session.id === activeId ? loadedDetail : null;
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [rejectionReasons, setRejectionReasons] = useState<
    Record<string, string>
  >({});
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [startUrl, setStartUrl] = useState(initialUrl);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const frameKey = useRef(0);
  const [frameTick, setFrameTick] = useState(0);

  const loadSessions = useCallback(async () => {
    const { ok, data } = await call<{ sessions: Session[] }>(
      "/api/workspace/browser/sessions"
    );
    if (ok) {
      setSessions(data.sessions ?? []);
      const firstId = data.sessions?.[0]?.id;
      if (firstId) {
        setActiveId((current) => current ?? firstId);
      }
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const { ok, data } = await call<NonNullable<typeof detail>>(
      `/api/workspace/browser/sessions/${id}`
    );
    if (ok) {
      setDetail(data);
    }
  }, []);

  const loadApprovals = useCallback(async () => {
    const { ok, data } = await call<{ approvals?: ApprovalRow[] }>(
      "/api/agents/approvals"
    );
    if (ok) {
      setApprovals(
        (data.approvals ?? []).filter((row) => row.status === "pending")
      );
    }
  }, []);

  useEffect(() => {
    loadSessions();
    loadApprovals();
  }, [loadSessions, loadApprovals]);

  useEffect(() => {
    if (!activeId) {
      return;
    }
    loadDetail(activeId);
    // Session state refreshes every 2s. The frame does NOT: a remote screenshot
    // (Browserless) can take longer than 2s, and re-keying the <img> on a timer
    // cancelled every request before it finished, so the live view stayed blank.
    // The next frame is requested only after the current one loads or fails.
    const timer = setInterval(() => {
      loadDetail(activeId);
    }, 2000);
    return () => clearInterval(timer);
  }, [activeId, loadDetail]);

  const nextFrame = useCallback((delayMs: number) => {
    const id = window.setTimeout(() => {
      frameKey.current += 1;
      setFrameTick(frameKey.current);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, []);

  const createSession = async () => {
    setBusy(true);
    setNotice(null);
    const { ok, data } = await call<{ session?: Session; error?: string }>(
      "/api/workspace/browser/sessions",
      {
        method: "POST",
        body: JSON.stringify({
          startUrl: startUrl || undefined,
          ttlMinutes: 15,
        }),
      }
    );
    setBusy(false);
    if (!ok || !data.session) {
      setNotice(`تعذّر إنشاء الجلسة: ${data.error ?? "خطأ غير معروف"}`);
      return;
    }
    setNotice("أُنشئت الجلسة. اضغط «تشغيل» ليُفتح المتصفح الحقيقي.");
    setTyped("");
    setActiveId(data.session.id);
    await loadSessions();
  };

  const control = async (action: string) => {
    if (!activeId) {
      return;
    }
    setBusy(true);
    setNotice(null);
    const { ok, data } = await call<{ session?: Session; error?: string }>(
      `/api/workspace/browser/sessions/${activeId}/control`,
      { method: "POST", body: JSON.stringify({ action }) }
    );
    setBusy(false);
    if (ok) {
      setNotice(`تم: ${CONTROL_LABELS[action] ?? action}`);
    } else {
      setNotice(`رُفض الإجراء (${action}): ${data.error ?? "غير مسموح"}`);
    }
    await loadDetail(activeId);
    await loadSessions();
  };

  const sendInput = async (command: Record<string, unknown>) => {
    if (
      !activeId ||
      !detail?.runtime.live ||
      detail.runtime.broken ||
      detail.session.controlHolder !== "human"
    ) {
      return;
    }
    const { ok, data } = await call<{ error?: string }>(
      `/api/workspace/browser/sessions/${activeId}/input`,
      {
        method: "POST",
        body: JSON.stringify(command),
      }
    );
    if (ok) {
      setNotice("نُفِّذ إدخالك على المتصفح الحي.");
    } else {
      setNotice(
        `رُفض الإدخال (${String(command.kind)}): ${data.error ?? "غير مسموح"}`
      );
    }
    await loadDetail(activeId);
  };

  const recover = async () => {
    if (!activeId) {
      return;
    }
    setBusy(true);
    const { ok, data } = await call<{ error?: string }>(
      `/api/workspace/browser/sessions/${activeId}/recover`,
      {
        method: "POST",
        body: "{}",
      }
    );
    setBusy(false);
    setNotice(
      ok
        ? "استُعيدت الجلسة بمتصفح جديد على نفس السجل."
        : `تعذّرت الاستعادة: ${data.error ?? "سبب غير معروف"}`
    );
    await loadDetail(activeId);
  };

  const decide = async (
    approvalId: string,
    decision: "approved" | "rejected"
  ) => {
    if (!canManage || decisionBusy) {
      return;
    }
    const reason = (rejectionReasons[approvalId] ?? "").trim();
    if (
      decision === "rejected" &&
      (reason.length < 4 || reason.length > 1000)
    ) {
      setNotice("اكتب سبب الرفض من أربعة أحرف على الأقل.");
      return;
    }
    setDecisionBusy(true);
    try {
      const { ok, data } = await call<{ error?: string }>(
        `/api/agents/approvals/${approvalId}`,
        {
          method: "POST",
          body: JSON.stringify({
            decision,
            displayedOrganizationId,
            reason: decision === "rejected" ? reason : undefined,
          }),
        }
      );
      setNotice(
        ok
          ? decision === "approved"
            ? "تمت الموافقة."
            : "تم الرفض."
          : data.error === "workspace_selection_changed"
            ? "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة."
            : `تعذّر القرار: ${data.error ?? "غير مسموح"}`
      );
      if (ok) {
        setRejectionReasons((current) => {
          const next = { ...current };
          delete next[approvalId];
          return next;
        });
        await loadApprovals();
      }
    } catch {
      setNotice("تعذر الاتصال. تحقق من سجل الموافقات قبل إعادة المحاولة.");
    } finally {
      setDecisionBusy(false);
    }
  };

  const session =
    detail?.session ?? sessions.find((row) => row.id === activeId) ?? null;
  const available = session ? (ACTIONABLE[session.status] ?? []) : [];
  const live = Boolean(detail?.runtime.live);

  return (
    <div
      className="flex flex-col gap-4 p-4 text-sm [&_a]:min-h-[36px] [&_button]:min-h-[44px] [&_button]:min-w-[44px]"
      dir="rtl"
      style={{ color: "#F8F9FA" }}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">متصفح الوكيل</h1>
        <p className="text-xs opacity-70">
          جلسة متصفح حقيقية خاصة بمساحتك. ما تراه صورة تُلتقط من المتصفح الآن، لا
          تسجيل سابق.
        </p>
        <p className="text-xs opacity-60">
          المحرك: {detail?.runtime.engine ?? "غير مُشغَّل"} · الجلسات النشطة:{" "}
          {
            sessions.filter(
              (row) => !["stopped", "expired", "failed"].includes(row.status)
            ).length
          }
        </p>
      </header>

      <section className="flex flex-wrap items-end gap-2 rounded border border-white/10 p-3">
        <label className="flex flex-1 flex-col gap-1 text-xs">
          عنوان الموقع (اختياري)
          <input
            className="rounded border border-white/20 bg-transparent px-2 py-1"
            dir="ltr"
            onChange={(event) => setStartUrl(event.target.value)}
            placeholder="https://example.com"
            value={startUrl}
          />
        </label>
        <button
          className="rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          disabled={busy}
          onClick={createSession}
          style={{ background: "#2E86AB" }}
          type="button"
        >
          جلسة جديدة
        </button>
      </section>

      {notice ? (
        <p
          className="rounded border border-white/10 px-3 py-2 text-xs"
          style={{ background: "rgba(162,59,114,0.15)" }}
        >
          {notice}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-4">
        <aside className="flex min-w-[200px] flex-col gap-1">
          <h2 className="text-xs font-semibold opacity-70">
            الجلسات ({sessions.length})
          </h2>
          {sessions.map((row) => (
            <button
              className="rounded border px-2 py-1 text-start text-xs"
              key={row.id}
              onClick={() => {
                if (row.id !== activeId) {
                  setTyped("");
                  setActiveId(row.id);
                }
              }}
              style={{
                borderColor:
                  row.id === activeId ? "#2E86AB" : "rgba(255,255,255,0.15)",
                background:
                  row.id === activeId ? "rgba(46,134,171,0.18)" : "transparent",
              }}
              type="button"
            >
              <span className="block font-medium">
                {STATUS_LABELS[row.status] ?? row.status}
              </span>
              <span className="block opacity-60" dir="ltr">
                {row.currentUrl ?? row.startUrl ?? "بلا عنوان"}
              </span>
            </button>
          ))}
          {sessions.length === 0 ? (
            <p className="text-xs opacity-60">لا جلسات بعد.</p>
          ) : null}
        </aside>

        <main className="flex min-w-[320px] flex-1 flex-col gap-3">
          {session ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="rounded px-2 py-0.5"
                  style={{ background: "rgba(46,134,171,0.25)" }}
                >
                  {STATUS_LABELS[session.status] ?? session.status}
                </span>
                <span className="opacity-70">
                  التحكم:{" "}
                  {session.controlHolder === "human" ? "بيدك" : "بيد الوكيل"}
                </span>
                <span className="opacity-60" dir="ltr">
                  {session.currentUrl ?? "—"}
                </span>
                {session.lastError ? (
                  <span style={{ color: "#ffb4b4" }}>
                    آخر خطأ: {session.lastError}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2">
                {available.includes("start") ? (
                  <button
                    className="rounded px-3 py-1.5 text-xs"
                    disabled={busy}
                    onClick={() => control("start")}
                    style={{ background: "#2E86AB" }}
                    type="button"
                  >
                    تشغيل
                  </button>
                ) : null}
                {available
                  .filter((action) => action !== "start")
                  .map((action) => (
                    <button
                      className="rounded border border-white/25 px-3 py-1.5 text-xs"
                      disabled={busy}
                      key={action}
                      onClick={() => control(action)}
                      type="button"
                    >
                      {CONTROL_LABELS[action]}
                    </button>
                  ))}
                {available.length === 0 ? (
                  <span className="text-xs opacity-60">
                    لا إجراءات متاحة في هذه الحالة.
                  </span>
                ) : null}
              </div>

              <div className="rounded border border-white/10 p-2">
                {detail?.runtime.broken ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-xs" style={{ color: "#ffb4b4" }}>
                      انقطعت جلسة المتصفح (
                      {detail.runtime.crashedReason ?? "سبب غير مُبلَّغ"}). لا تُعرض
                      صورة قديمة.
                    </p>
                    <button
                      className="self-start rounded px-3 py-1.5 text-xs"
                      disabled={busy}
                      onClick={recover}
                      style={{ background: "#A23B72" }}
                      type="button"
                    >
                      استعادة الجلسة
                    </button>
                  </div>
                ) : live ? (
                  <>
                    <LiveFrame
                      controlled={session.controlHolder === "human"}
                      key={session.id}
                      onClickPoint={(point) => {
                        if (session.id !== activeId) {
                          return;
                        }
                        if (session.controlHolder !== "human") {
                          setNotice(
                            "تولَّ التحكم أولًا لينفّذ نقرك على المتصفح الحقيقي."
                          );
                          return;
                        }
                        sendInput({ kind: "click", ...point });
                      }}
                      onError={() => nextFrame(3000)}
                      onLoad={() => nextFrame(1000)}
                      src={`/api/workspace/browser/sessions/${session.id}/frame?t=${frameTick}`}
                    />
                    {session.controlHolder === "human" ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input
                          className="flex-1 rounded border border-white/20 bg-transparent px-2 py-1 text-xs"
                          onChange={(event) => setTyped(event.target.value)}
                          placeholder="اكتب هنا ثم أرسل إلى الصفحة"
                          value={typed}
                        />
                        <button
                          className="rounded border border-white/25 px-2 py-1 text-xs"
                          onClick={() => {
                            sendInput({ kind: "type", text: typed });
                            setTyped("");
                          }}
                          type="button"
                        >
                          كتابة
                        </button>
                        <button
                          className="rounded border border-white/25 px-2 py-1 text-xs"
                          onClick={() => {
                            sendInput({
                              kind: "type",
                              text: typed,
                              submit: true,
                            });
                            setTyped("");
                          }}
                          type="button"
                        >
                          كتابة وإرسال
                        </button>
                        <button
                          className="rounded border border-white/25 px-2 py-1 text-xs"
                          onClick={() => {
                            sendInput({ kind: "scroll", deltaY: 600 });
                          }}
                          type="button"
                        >
                          نزول
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs opacity-70">
                    لا متصفح متصل بهذه الجلسة الآن. تُعرض الصورة الحيّة فقط عندما
                    يكون المتصفح مفتوحًا فعليًا.
                  </p>
                )}
              </div>

              <div>
                <h3 className="mb-1 text-xs font-semibold opacity-70">
                  طلبات الموافقة المعلّقة ({approvals.length})
                </h3>
                {approvals.length === 0 ? (
                  <p className="text-xs opacity-60">لا طلبات معلّقة.</p>
                ) : (
                  <ul className="flex flex-col gap-1 text-xs">
                    {approvals.map((row) => (
                      <li
                        className="rounded border border-white/10 p-2"
                        key={row.id}
                      >
                        <p className="mb-1">{row.reason}</p>
                        {canManage ? (
                          <label className="mb-2 flex flex-col gap-1">
                            سبب الرفض (أربعة أحرف على الأقل)
                            <input
                              className="rounded border border-white/25 bg-transparent px-2 py-1"
                              maxLength={1000}
                              onChange={(event) =>
                                setRejectionReasons((current) => ({
                                  ...current,
                                  [row.id]: event.target.value,
                                }))
                              }
                              value={rejectionReasons[row.id] ?? ""}
                            />
                          </label>
                        ) : null}
                        <div className="flex gap-2">
                          <button
                            className="rounded px-2 py-1"
                            disabled={!canManage || decisionBusy}
                            onClick={() => decide(row.id, "approved")}
                            style={{ background: "#2E86AB" }}
                            type="button"
                          >
                            موافقة
                          </button>
                          <button
                            className="rounded border border-white/25 px-2 py-1"
                            disabled={
                              !canManage ||
                              decisionBusy ||
                              (rejectionReasons[row.id] ?? "").trim().length < 4
                            }
                            onClick={() => decide(row.id, "rejected")}
                            type="button"
                          >
                            رفض
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="mb-1 text-xs font-semibold opacity-70">
                  سجل الخطوات ({detail?.events.length ?? 0})
                </h3>
                <ol className="flex flex-col gap-1 text-xs">
                  {(detail?.events ?? []).map((event) => (
                    <li key={event.id}>
                      <span className="opacity-50">#{event.seq}</span> ·{" "}
                      {event.kind} ·{" "}
                      {event.actor === "human"
                        ? "أنت"
                        : event.actor === "system"
                          ? "النظام"
                          : "الوكيل"}
                    </li>
                  ))}
                  {(detail?.events.length ?? 0) === 0 ? (
                    <li className="opacity-60">لا خطوات بعد.</li>
                  ) : null}
                </ol>
              </div>

              <div>
                <h3 className="mb-1 text-xs font-semibold opacity-70">
                  لقطات محفوظة ({detail?.evidence.length ?? 0})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {(detail?.evidence ?? []).map((shot) => (
                    <Image
                      alt={shot.label}
                      className="h-24 w-auto rounded border border-white/10"
                      height={FRAME_HEIGHT}
                      key={shot.id}
                      loading="eager"
                      src={`/api/workspace/browser/sessions/${session.id}/evidence/${shot.id}`}
                      unoptimized
                      width={FRAME_WIDTH}
                    />
                  ))}
                  {(detail?.evidence.length ?? 0) === 0 ? (
                    <p className="text-xs opacity-60">لا لقطات بعد.</p>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs opacity-70">أنشئ جلسة لتبدأ.</p>
          )}
        </main>
      </div>
    </div>
  );
}
