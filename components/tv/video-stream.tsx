"use client";

import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatDuration, type TvVideo } from "@/lib/tv/videos";

type Lang = "ar" | "en";

/**
 * ZOOKA VIDEO STREAM — a horizontal strip of video cards.
 *
 * - Each video has one card. The strip pans back at either end.
 * - Arrow buttons move it right/left; on phones it can also be swiped.
 * - The motion pauses on hover, on keyboard focus, when the tab is hidden,
 *   and never runs under prefers-reduced-motion.
 * - Cards show posters only; no video element loads until someone opens one,
 *   and nothing ever plays with sound on its own.
 */
export function VideoStream({
  videos,
  lang,
  hrefFor = (video) => `/tv?v=${video.id}`,
  showDraftBadge = true,
}: {
  videos: TvVideo[];
  lang: Lang;
  hrefFor?: (video: TvVideo) => string;
  showDraftBadge?: boolean;
}) {
  const ar = lang === "ar";
  const track = useRef<HTMLUListElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  // Manual moves (arrows, swipe) hold the auto-scroll briefly so they
  // don't fight each other.
  const holdUntil = useRef(0);
  const [canScroll, setCanScroll] = useState(false);
  const sign = ar ? -1 : 1;

  useEffect(() => {
    const el = track.current;
    if (!el || videos.length < 2) {
      setCanScroll(false);
      return;
    }
    const measure = () => setCanScroll(el.scrollWidth > el.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [videos.length]);

  function step(direction: 1 | -1) {
    const el = track.current;
    if (!el) {
      return;
    }
    const first = el.firstElementChild;
    const second = first?.nextElementSibling;
    if (!first || !second) {
      return;
    }
    const stride = Math.abs(
      second.getBoundingClientRect().left - first.getBoundingClientRect().left
    );
    const max = el.scrollWidth - el.clientWidth;
    const current = Math.abs(el.scrollLeft);
    let next = Math.min(max, Math.max(0, current + direction * stride));
    if (direction === 1 && current >= max - 1) {
      next = 0;
    }
    if (direction === -1 && current <= 1) {
      next = max;
    }
    holdUntil.current = performance.now() + 900;
    el.scrollTo({
      left: sign * next,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  useEffect(() => {
    const el = track.current;
    if (!el || !autoScroll || hovered || keyboardFocus || !canScroll) {
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let position = Math.abs(el.scrollLeft);
    let direction = 1;
    let last = performance.now();
    let frame = 0;
    let inView = false;
    const tick = (now: number) => {
      const dt = Math.min(now - last, 64);
      last = now;
      if (now > holdUntil.current) {
        const max = el.scrollWidth - el.clientWidth;
        position = Math.max(0, Math.min(max, position + direction * 0.04 * dt));
        if (position >= max) {
          direction = -1;
        }
        if (position <= 0) {
          direction = 1;
        }
        el.scrollLeft = sign * position;
      } else {
        position = Math.abs(el.scrollLeft);
      }
      frame = requestAnimationFrame(tick);
    };
    const updateMotion = () => {
      cancelAnimationFrame(frame);
      if (inView && document.visibilityState === "visible" && !reduce.matches) {
        position = Math.abs(el.scrollLeft);
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updateMotion();
    });
    observer.observe(el);
    document.addEventListener("visibilitychange", updateMotion);
    reduce.addEventListener("change", updateMotion);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", updateMotion);
      reduce.removeEventListener("change", updateMotion);
    };
  }, [autoScroll, canScroll, hovered, keyboardFocus, sign]);

  if (videos.length === 0) {
    return null;
  }

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: hover/focus only pause auto-advance (WCAG 2.2.2); every control stays a real button or link
    <section
      aria-label="ZOOKA VIDEO STREAM"
      aria-roledescription={ar ? "شريط فيديو" : "carousel"}
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setKeyboardFocus(false);
        }
      }}
      onFocus={(event) =>
        setKeyboardFocus(event.target.matches(":focus-visible"))
      }
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") {
          setHovered(true);
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") {
          setHovered(false);
        }
      }}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-muted-foreground font-mono text-xs tracking-[0.2em] uppercase">
          ZOOKA VIDEO STREAM
        </p>
        <div className="flex gap-2" hidden={!canScroll}>
          <button
            aria-label={
              ar ? "تمرير الفيديوهات تلقائيًا" : "Automatic video scrolling"
            }
            aria-pressed={autoScroll}
            className="border-border hover:bg-muted focus-visible:ring-ring inline-flex size-11 items-center justify-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:outline-none motion-reduce:hidden"
            onClick={() => setAutoScroll((enabled) => !enabled)}
            title={
              autoScroll
                ? ar
                  ? "إيقاف التمرير التلقائي مؤقتًا"
                  : "Pause automatic scrolling"
                : ar
                  ? "استئناف التمرير التلقائي"
                  : "Resume automatic scrolling"
            }
            type="button"
          >
            {autoScroll ? (
              <Pause className="size-4" />
            ) : (
              <Play className="size-4" />
            )}
          </button>
          <button
            aria-label={ar ? "الفيديو السابق" : "Previous video"}
            className="border-border hover:bg-muted focus-visible:ring-ring inline-flex size-11 items-center justify-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => step(-1)}
            type="button"
          >
            {ar ? (
              <ChevronRight className="size-4" />
            ) : (
              <ChevronLeft className="size-4" />
            )}
          </button>
          <button
            aria-label={ar ? "الفيديو التالي" : "Next video"}
            className="border-border hover:bg-muted focus-visible:ring-ring inline-flex size-11 items-center justify-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => step(1)}
            type="button"
          >
            {ar ? (
              <ChevronLeft className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
          </button>
        </div>
      </div>

      <ul
        className="-mx-1 flex [scrollbar-width:none] gap-4 overflow-x-auto px-1 pb-3 [&::-webkit-scrollbar]:hidden"
        data-testid="video-stream-track"
        dir={ar ? "rtl" : "ltr"}
        onTouchEnd={() => {
          holdUntil.current = performance.now() + 1500;
        }}
        onTouchStart={() => {
          holdUntil.current = performance.now() + 60_000;
        }}
        ref={track}
      >
        {videos.map((video, index) => (
          <li
            aria-label={`${index + 1} / ${videos.length}`}
            aria-roledescription={ar ? "بطاقة فيديو" : "slide"}
            className="w-[78%] shrink-0 sm:w-[46%] lg:w-[31%]"
            dir={ar ? "rtl" : "ltr"}
            key={video.id}
          >
            <Link
              className="group border-border bg-card focus-visible:ring-ring block overflow-hidden rounded-2xl border transition-transform duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transform-none"
              href={hrefFor(video)}
            >
              <div className="bg-muted relative aspect-video overflow-hidden">
                {/* biome-ignore lint/performance/noImgElement: plain lazy poster keeps the strip free of image-optimizer requests */}
                <img
                  alt=""
                  className={`h-full w-full ${video.height > video.width ? "object-contain" : "object-cover"} transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transform-none`}
                  decoding="async"
                  height={360}
                  loading="lazy"
                  src={video.thumbnail}
                  width={640}
                />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="inline-flex size-12 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/30 backdrop-blur-sm">
                    <Play
                      className="size-5 translate-x-px"
                      fill="currentColor"
                    />
                  </span>
                </span>
                <span className="absolute end-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[11px] text-white">
                  {formatDuration(video.duration)}
                </span>
                <span className="absolute start-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] text-white">
                  {video.platform === "site" ? "zooka-ai.com" : video.platform}
                </span>
                {showDraftBadge && video.visibility === "review" ? (
                  <span className="absolute end-2 top-2 rounded-md bg-amber-400 px-1.5 py-0.5 text-[11px] font-medium text-black">
                    {ar ? "مسودة للمراجعة" : "Draft for review"}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1 p-4">
                <h3 className="line-clamp-1 font-medium">
                  {video.title[lang]}
                </h3>
                <p className="text-muted-foreground text-xs">
                  <time dateTime={video.publishDate}>{video.publishDate}</time>
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
