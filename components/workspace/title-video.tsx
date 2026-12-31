"use client";

import { useEffect, useRef, useState } from "react";
import { drawTitleFrame } from "@/lib/studio/title-frame";

function supportedType() {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function" ||
    typeof HTMLCanvasElement.prototype.captureStream !== "function"
  ) {
    return "";
  }
  return (
    ["video/webm;codecs=vp8", "video/webm", "video/mp4"].find((type) =>
      MediaRecorder.isTypeSupported(type)
    ) ?? ""
  );
}

export function TitleVideo({ ar }: { ar: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  const [label, setLabel] = useState("");
  const [portrait, setPortrait] = useState(false);
  const [seconds, setSeconds] = useState(5);
  const [mime, setMime] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const busy = progress !== null;
  useEffect(() => {
    setMime(supportedType());
    return () => cancel.current?.();
  }, []);
  useEffect(
    () => () => {
      if (url) {
        URL.revokeObjectURL(url);
      }
    },
    [url]
  );
  useEffect(() => {
    if (canvas.current && !busy) {
      canvas.current.width = portrait ? 720 : 1280;
      canvas.current.height = portrait ? 1280 : 720;
      drawTitleFrame(canvas.current, label, 0);
    }
  }, [label, busy, portrait]);
  function reset() {
    setUrl("");
    setError(false);
  }
  function start() {
    const element = canvas.current;
    if (!mime || !label.trim() || !element || cancel.current) {
      return;
    }
    reset();
    const parts: Blob[] = [];
    let recorder: MediaRecorder | undefined;
    let stream: MediaStream | undefined;
    let frame = 0;
    function release() {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
      cancel.current = null;
      if (recorder) {
        recorder.onstop = null;
        recorder.onerror = null;
        recorder.ondataavailable = null;
        if (recorder.state === "recording") {
          recorder.stop();
        }
      }
      for (const track of stream?.getTracks() ?? []) {
        track.stop();
      }
    }
    function fail() {
      release();
      setProgress(null);
      setError(true);
    }
    function onVisibility() {
      if (document.hidden) {
        fail();
      }
    }
    try {
      drawTitleFrame(element, label, 0);
      stream = element.captureStream(30);
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 3_600_000,
      });
      cancel.current = release;
      document.addEventListener("visibilitychange", onVisibility);
      recorder.ondataavailable = (event) => {
        if (event.data.size) {
          parts.push(event.data);
        }
      };
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (!parts.length) {
          fail();
          return;
        }
        release();
        setProgress(null);
        setUrl(URL.createObjectURL(new Blob(parts, { type: mime })));
      };
      recorder.start();
      setProgress(0);
      const started = performance.now();
      const tick = (now: number) => {
        const elapsed = Math.min(
          1,
          Math.max(0, (now - started) / (seconds * 1000))
        );
        drawTitleFrame(element, label, elapsed);
        setProgress(Math.round(100 * elapsed));
        if (elapsed < 1) {
          frame = requestAnimationFrame(tick);
        } else if (recorder?.state === "recording") {
          recorder.stop();
        }
      };
      frame = requestAnimationFrame(tick);
    } catch {
      fail();
    }
  }
  const field = "min-h-11 rounded-lg border p-2 text-sm";
  return (
    <section className="grid items-center gap-4 rounded-2xl border p-4 md:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className="font-semibold">
          {ar ? "بطاقة فيديو متحركة" : "Animated title card"}
        </h2>
        <p className="text-muted-foreground text-sm">
          {ar
            ? "مقطع صامت يُصدّر على جهازك دون رفع أو خصم. اترك التبويب ظاهرًا حتى يكتمل."
            : "Silent video encoded on this device without upload or charge. Keep this tab visible during export."}
        </p>
        <input
          aria-label={ar ? "نص البطاقة" : "Title text"}
          className={field}
          disabled={busy}
          maxLength={52}
          onChange={(e) => {
            reset();
            setLabel(e.target.value);
          }}
          placeholder={ar ? "اكتب عنوان المقطع" : "Type a title"}
          value={label}
        />
        <div className="flex flex-wrap gap-2">
          <select
            aria-label={ar ? "الأبعاد" : "Aspect ratio"}
            className={field}
            disabled={busy}
            onChange={(e) => {
              reset();
              setPortrait(e.target.value === "9:16");
            }}
            value={portrait ? "9:16" : "16:9"}
          >
            <option value="16:9">1280 × 720</option>
            <option value="9:16">720 × 1280</option>
          </select>
          <select
            aria-label={ar ? "المدة" : "Duration"}
            className={field}
            disabled={busy}
            onChange={(e) => {
              reset();
              setSeconds(Number(e.target.value));
            }}
            value={seconds}
          >
            {[3, 5, 10].map((value) => (
              <option key={value} value={value}>
                {value} {ar ? "ثوانٍ" : "seconds"}
              </option>
            ))}
          </select>
          {busy ? (
            <button
              className={field}
              onClick={() => {
                cancel.current?.();
                setProgress(null);
              }}
              type="button"
            >
              {ar ? "إلغاء" : "Cancel"} · {progress}%
            </button>
          ) : (
            <button
              className="min-h-11 rounded-lg bg-blue-600 px-4 text-sm text-white disabled:opacity-50"
              disabled={!label.trim() || !mime}
              onClick={start}
              type="button"
            >
              {ar ? "تصدير الفيديو" : "Export video"}
            </button>
          )}
        </div>
        {mime === "" && (
          <p role="status">
            {ar
              ? "متصفحك لا يدعم التصدير المحلي."
              : "Local encoding is unavailable in this browser."}
          </p>
        )}
        {error && (
          <p role="alert">
            {ar
              ? "توقّف التصدير. أبقِ التبويب مفتوحًا وأعِد المحاولة."
              : "Export stopped. Keep the tab visible and retry."}
          </p>
        )}
        {url && (
          <a
            className="underline"
            download={mime?.includes("mp4") ? "zooka.mp4" : "zooka.webm"}
            href={url}
          >
            {ar ? "تنزيل المقطع" : "Download video"}
          </a>
        )}
      </div>
      <canvas
        aria-label={ar ? "معاينة المقطع" : "Video preview"}
        className="mx-auto max-h-80 w-auto max-w-full rounded-xl"
        height={portrait ? 1280 : 720}
        ref={canvas}
        width={portrait ? 720 : 1280}
      />
    </section>
  );
}
