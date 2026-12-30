"use client";

import { Camera, QrCode } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { boundedQrDimensions, stopQrCapture } from "@/lib/qr/capture";
import {
  PUBLIC_QR_LINKS,
  parseWorkspaceQr,
  QR_ORIGIN,
  type QrDestination,
} from "@/lib/qr/workspace-links";
import { QrLink } from "./qr-link";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function WorkspaceQrCenter({ lang }: { lang: "ar" | "en" }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const [open, setOpen] = useState(false);
  const [camera, setCamera] = useState(false);
  const [manual, setManual] = useState("");
  const [destination, setDestination] = useState<QrDestination | null>(null);
  const [notice, setNotice] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  // A generation token stops any late permission response after close/unmount.
  const scanGeneration = useRef(0);
  useEffect(() => {
    const reveal = () => {
      if (window.location.hash === "#qr-center") {
        setOpen(true);
      }
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);

  const stop = useCallback(() => {
    scanGeneration.current += 1;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
    }
    frameRef.current = null;
    stopQrCapture(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamera(false);
  }, []);

  useEffect(
    () => () => {
      scanGeneration.current += 1;
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
      stopQrCapture(streamRef.current);
      streamRef.current = null;
    },
    []
  );

  const result = useCallback(
    (raw: string) => {
      const parsed = parseWorkspaceQr(raw);
      stop();
      setDestination(parsed);
      setNotice(
        parsed
          ? ""
          : ar
            ? "هذا الرمز غير مدعوم. لم يتم فتح أي رابط."
            : "Unsupported QR. Nothing was opened."
      );
    },
    [ar, stop]
  );

  const start = async () => {
    stop();
    setDestination(null);
    setNotice("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice(
        t(
          "الكاميرا غير متاحة. استخدم صورة أو رابطًا.",
          "Camera unavailable. Use an image or a link."
        )
      );
      return;
    }
    const token = ++scanGeneration.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (token !== scanGeneration.current) {
        stopQrCapture(stream);
        return;
      }
      const video = videoRef.current;
      if (!video) {
        stopQrCapture(stream);
        return;
      }
      streamRef.current = stream;
      video.srcObject = stream;
      setCamera(true);
      await video.play();
      const decode = (await import("jsqr")).default;
      if (token !== scanGeneration.current) {
        return;
      }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("canvas_unavailable");
      }
      let last = 0;
      const scan = (time: number) => {
        if (token !== scanGeneration.current) {
          return;
        }
        try {
          const size = boundedQrDimensions(video.videoWidth, video.videoHeight);
          if (size && time - last >= 180) {
            last = time;
            if (canvas.width !== size.width) {
              canvas.width = size.width;
            }
            if (canvas.height !== size.height) {
              canvas.height = size.height;
            }
            ctx.drawImage(video, 0, 0, size.width, size.height);
            const bytes = ctx.getImageData(0, 0, size.width, size.height);
            const code = decode(bytes.data, size.width, size.height, {
              inversionAttempts: "attemptBoth",
            });
            if (code) {
              result(code.data);
              return;
            }
          }
        } catch {
          stop();
          setNotice(ar ? "تعذر المسح من الكاميرا." : "Camera scan failed.");
          return;
        }
        frameRef.current = requestAnimationFrame(scan);
      };
      frameRef.current = requestAnimationFrame(scan);
    } catch {
      if (token === scanGeneration.current) {
        stop();
        setNotice(
          t(
            "تعذر تشغيل الكاميرا أو لم تأذن بها. أعد تحميل الصفحة إذا فتحتها من قسم آخر، أو استخدم صورة أو رابطًا.",
            "Camera could not start or permission was not granted. Reload this page if you opened it from another section, or use an image or a link."
          )
        );
      }
    }
  };

  const readImage = async (file: File | undefined) => {
    stop();
    setDestination(null);
    setNotice("");
    if (!file) {
      return;
    }
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > MAX_IMAGE_BYTES
    ) {
      setNotice(
        t(
          "اختر صورة PNG أو JPEG أو WebP حتى 8 MB.",
          "Choose a PNG, JPEG or WebP up to 8 MB."
        )
      );
      return;
    }
    const token = ++scanGeneration.current;
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      if (token !== scanGeneration.current) {
        return;
      }
      if (bitmap.width * bitmap.height > 20_000_000) {
        throw new Error("image_too_large");
      }
      const size = boundedQrDimensions(bitmap.width, bitmap.height, 1600);
      if (!size) {
        throw new Error("invalid_image");
      }
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("canvas_unavailable");
      }
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      const decode = (await import("jsqr")).default;
      if (token !== scanGeneration.current) {
        return;
      }
      const code = decode(
        ctx.getImageData(0, 0, size.width, size.height).data,
        size.width,
        size.height,
        { inversionAttempts: "attemptBoth" }
      );
      if (code) {
        result(code.data);
      } else {
        setNotice(
          t("لم أجد رمز QR في الصورة.", "No QR code found in the image.")
        );
      }
    } catch {
      if (token === scanGeneration.current) {
        setNotice(t("تعذر قراءة الصورة.", "Could not decode the image."));
      }
    } finally {
      bitmap?.close();
    }
  };

  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-xl border p-3"
      data-testid="workspace-qr-center"
      dir={ar ? "rtl" : "ltr"}
      id="qr-center"
    >
      <button
        aria-expanded={open}
        className="flex min-h-11 items-center gap-2 text-start font-semibold"
        onClick={() => {
          if (open) {
            stop();
          }
          setOpen(!open);
          setDestination(null);
          setNotice("");
        }}
        type="button"
      >
        <QrCode aria-hidden="true" className="size-5" />
        {t("مركز رموز QR", "QR center")}
      </button>
      {open ? (
        <>
          <p className="text-muted-foreground text-xs">
            {t(
              "الفحص والتوليد محليان. الرابط لا يفوض الوكيل ولا ينفذ مهمة تلقائيًا.",
              "Scan and generation are local. Links do not authorize agents or run tasks automatically."
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="inline-flex min-h-11 items-center gap-2 rounded border px-3 text-xs"
              onClick={camera ? stop : start}
              type="button"
            >
              <Camera aria-hidden="true" className="size-4" />
              {camera
                ? t("إيقاف الكاميرا", "Stop camera")
                : t("مسح بالكاميرا", "Scan with camera")}
            </button>
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded border px-3 text-xs">
              {t("قراءة صورة QR", "Scan QR image")}
              <input
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  readImage(file);
                }}
                type="file"
              />
            </label>
          </div>
          <video
            autoPlay
            className={camera ? "w-full max-w-sm rounded" : "hidden"}
            muted
            playsInline
            ref={videoRef}
          >
            <track kind="captions" />
          </video>
          <label className="flex min-w-0 flex-col gap-1 text-xs">
            {t(
              "ألصق رابط رمز زوكا أو بوت خارجي",
              "Paste a ZOOKA or external bot QR link"
            )}
            <input
              className="min-w-0 rounded border p-2 text-sm"
              dir="ltr"
              maxLength={256}
              onChange={(e) => {
                setManual(e.target.value);
                setDestination(null);
                setNotice("");
              }}
              value={manual}
            />
          </label>
          <button
            className="self-start rounded border px-3 py-2 text-xs"
            disabled={!manual.trim()}
            onClick={() => result(manual)}
            type="button"
          >
            {t("معاينة الرابط", "Review link")}
          </button>
          {notice ? (
            <p className="text-sm" role="status">
              {notice}
            </p>
          ) : null}
          {destination ? (
            <div className="space-y-2 rounded border p-3">
              <p className="text-xs break-all" dir="ltr">
                {destination.display}
              </p>
              <p className="text-xs">
                {destination.external
                  ? t(
                      "رابط خارجي، لن يُربط بحسابك تلقائيًا.",
                      "External link; it will not be linked to your account automatically."
                    )
                  : t(
                      "يظل الوصول خاضعًا لحسابك ومساحة عملك الحالية.",
                      "Access remains subject to your account and current workspace."
                    )}
              </p>
              <a
                className="inline-block rounded border px-3 py-2 text-sm"
                href={destination.href}
                rel={destination.external ? "noopener noreferrer" : undefined}
                target={destination.external ? "_blank" : undefined}
              >
                {t("فتح الرابط بعد المراجعة", "Open reviewed link")}
              </a>
              <QrLink href={destination.display} lang={lang} />
            </div>
          ) : null}
          <h3 className="font-medium">
            {t(
              "رموز الوكالة والمشاريع العامة",
              "Agency and public project codes"
            )}
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {PUBLIC_QR_LINKS.map((entry) => (
              <li className="min-w-0 rounded border p-2" key={entry.id}>
                <p className="text-xs">{ar ? entry.ar : entry.en}</p>
                <QrLink href={QR_ORIGIN + entry.path} lang={lang} />
              </li>
            ))}
          </ul>
          <p className="text-xs">
            <a className="underline" href="/settings/channels">
              {t(
                "إدارة قنوات التليجرام وغيرها داخل مساحة العمل",
                "Manage Telegram and other workspace channels"
              )}
            </a>
          </p>
        </>
      ) : null}
    </section>
  );
}
