"use client";
import { useRef, useState } from "react";

// Initial viewport in lib/browser/runtime.ts. A resumed browser may use a
// different size, so click coordinates always use the current frame's pixels.
export const FRAME_WIDTH = 1366;
export const FRAME_HEIGHT = 900;
interface Point {
  x: number;
  y: number;
}
interface FrameCursor extends Point {
  width: number;
  height: number;
}

export function LiveFrame({
  lang = "ar",
  controlled,
  src,
  onClickPoint,
  onLoad,
  onError,
}: {
  lang?: "ar" | "en";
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
          ? lang === "en"
            ? "Live browser. Use arrow keys and Enter to click."
            : "لقطة حية من المتصفح. حرّك المؤشر بالأسهم ثم اضغط إدخال للنقر."
          : lang === "en"
            ? "Live browser. Take control to interact."
            : "لقطة حية من المتصفح. تولَّ التحكم أولًا."
      }
      className="relative block w-full rounded border-0 bg-transparent p-0"
      onBlur={() => setCursor(null)}
      onClick={(event) => {
        const image = frame.current;
        if (!controlled || !image?.naturalWidth || !image.naturalHeight) {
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
          alt={lang === "ar" ? "لقطة حية من المتصفح" : "Live browser"}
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
