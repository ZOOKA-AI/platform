"use client";

import { QrCode } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { parseWorkspaceQr } from "@/lib/qr/workspace-links";

/** Local generation only; no external QR service ever receives a link. */
export function QrLink({ href, lang }: { href: string; lang: "ar" | "en" }) {
  const ar = lang === "ar";
  const [shown, setShown] = useState(false);
  const [image, setImage] = useState<{ href: string; data: string } | null>(
    null
  );
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const destination = parseWorkspaceQr(href);
  if (!destination) {
    return null;
  }
  const currentImage = image?.href === destination.display ? image.data : null;

  async function toggle() {
    if (!destination) {
      return;
    }
    if (shown) {
      setShown(false);
      return;
    }
    setShown(true);
    setError(false);
    if (currentImage) {
      return;
    }
    setBusy(true);
    try {
      const qr = await import("qrcode");
      const data = await qr.toDataURL(destination.display, {
        errorCorrectionLevel: "M",
        margin: 4,
        width: 256,
      });
      setImage({ href: destination.display, data });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <button
        aria-expanded={shown}
        className="border-border inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-xs"
        disabled={busy}
        onClick={toggle}
        type="button"
      >
        <QrCode aria-hidden="true" className="size-4" />
        {shown ? (ar ? "إخفاء QR" : "Hide QR") : ar ? "عرض QR" : "Show QR"}
      </button>
      {shown ? (
        <div className="space-y-2 rounded-lg border p-3">
          {currentImage ? (
            <Image
              alt={
                ar ? "رمز QR للرابط المعروض" : "QR code for the displayed link"
              }
              className="h-auto max-w-full rounded bg-white"
              height={256}
              src={currentImage}
              unoptimized
              width={256}
            />
          ) : (
            <p aria-live="polite" className="text-sm">
              {error
                ? ar
                  ? "تعذر إنشاء الرمز محليًا."
                  : "Could not generate the code locally."
                : ar
                  ? "جارٍ إنشاء الرمز…"
                  : "Creating QR…"}
            </p>
          )}
          <p className="text-xs break-all" dir="ltr">
            {destination.display}
          </p>
          <p className="text-muted-foreground text-xs">
            {ar
              ? "الرابط للتنقل فقط، ولا يمنح وصولًا أو صلاحيات."
              : "Navigation only. No access or permissions are granted."}
          </p>
          {currentImage ? (
            <a
              className="inline-block text-xs underline"
              download="zooka-qr.png"
              href={currentImage}
            >
              {ar ? "تحميل الصورة" : "Download image"}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
