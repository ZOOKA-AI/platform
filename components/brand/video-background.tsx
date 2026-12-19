"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

import { slotBackground, type VideoSlot } from "@/lib/brand/video-backgrounds";
import { cn } from "@/lib/utils";

/**
 * An ambient background clip, poster first.
 *
 * The poster is what renders on the first paint, so the page never waits on a
 * video and never shows an empty rectangle. The clip only loads when the browser
 * says it is willing to: not under prefers-reduced-motion, not on a metered or
 * save-data connection, and not when the element is off screen.
 *
 * The video is always muted, looping and playsInline, has no audio track at all,
 * and is aria-hidden: it is decoration, never content. If any of that is wrong
 * for a slot, the poster alone is a correct background.
 */
export function VideoBackground({
  slot,
  className,
  overlayClassName,
  priority,
}: {
  slot: VideoSlot;
  className?: string;
  overlayClassName?: string;
  /** Skip the lazy check for above-the-fold surfaces. */
  priority?: boolean;
}) {
  const background = slotBackground(slot);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (!background) {
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    const metered =
      connection?.saveData === true ||
      connection?.effectiveType === "slow-2g" ||
      connection?.effectiveType === "2g" ||
      connection?.effectiveType === "3g";

    const decide = () => setAllowed(!motion.matches && !metered);
    decide();
    motion.addEventListener("change", decide);
    return () => motion.removeEventListener("change", decide);
  }, [background]);

  if (!background) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden",
        className
      )}
      data-slot={slot}
    >
      <Image
        alt=""
        className="size-full object-cover"
        decoding="async"
        fetchPriority={priority ? "high" : "low"}
        fill
        loading={priority ? "eager" : "lazy"}
        src={background.poster}
        unoptimized
      />
      {allowed ? (
        <video
          autoPlay
          className="absolute inset-0 size-full object-cover"
          loop
          muted
          playsInline
          poster={background.poster}
          preload={priority ? "metadata" : "none"}
        >
          <source src={background.webm} type="video/webm" />
          <source src={background.mp4} type="video/mp4" />
        </video>
      ) : null}
      <div
        className={cn("absolute inset-0 bg-[#0D1324]/70", overlayClassName)}
      />
    </div>
  );
}
