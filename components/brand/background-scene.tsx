"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

import {
  BACKGROUND_SCENE_EVENT,
  BACKGROUND_SCENE_KEY,
  sceneById,
  sceneMedia,
} from "@/lib/brand/background-scenes";

/** Reads the saved scene; storage can be missing or blocked, which means "none". */
export function readSavedScene(): string {
  try {
    return window.localStorage.getItem(BACKGROUND_SCENE_KEY) ?? "none";
  } catch {
    return "none";
  }
}

export function saveScene(id: string) {
  try {
    window.localStorage.setItem(BACKGROUND_SCENE_KEY, id);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  window.dispatchEvent(new CustomEvent(BACKGROUND_SCENE_EVENT, { detail: id }));
}

/**
 * The workspace background the user picked in Settings → Appearance.
 *
 * Sits behind the content (the parent is an isolated stacking context), under a
 * dark veil so text keeps its contrast. A clip only plays when the browser allows
 * motion and the connection is not save-data or 2G/3G; otherwise the still frame
 * is the background. Nothing renders for "none", the default.
 */
export function BackgroundScene() {
  const [sceneId, setSceneId] = useState("none");
  const [motionOk, setMotionOk] = useState(false);

  useEffect(() => {
    setSceneId(readSavedScene());
    const onChange = (event: Event) =>
      setSceneId((event as CustomEvent<string>).detail);
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKGROUND_SCENE_KEY) {
        setSceneId(event.newValue ?? "none");
      }
    };
    window.addEventListener(BACKGROUND_SCENE_EVENT, onChange);
    window.addEventListener("storage", onStorage);

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    const metered =
      connection?.saveData === true ||
      ["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "");
    const decide = () => setMotionOk(!motion.matches && !metered);
    decide();
    motion.addEventListener("change", decide);
    return () => {
      window.removeEventListener(BACKGROUND_SCENE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
      motion.removeEventListener("change", decide);
    };
  }, []);

  const media = sceneMedia(sceneById(sceneId));
  if (!media) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10"
      data-bg-scene={sceneId}
    >
      <div className="sticky top-0 h-dvh w-full overflow-hidden">
        <div className="absolute inset-0">
          <Image
            alt=""
            className="size-full object-cover"
            decoding="async"
            fill
            loading="eager"
            src={media.still}
            unoptimized
          />
        </div>
        {motionOk && media.mp4 ? (
          <video
            autoPlay
            className="absolute inset-0 size-full object-cover"
            key={sceneId}
            loop
            muted
            playsInline
            poster={media.still}
            preload="metadata"
          >
            {media.webm ? <source src={media.webm} type="video/webm" /> : null}
            <source src={media.mp4} type="video/mp4" />
          </video>
        ) : null}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(8,13,27,0.72),rgba(8,13,27,0.86))]" />
      </div>
    </div>
  );
}
