"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

import {
  BACKGROUND_STILL_ONLY_EVENT,
  BACKGROUND_STILL_ONLY_KEY,
  type BackgroundConnection,
  parseStillOnlyPreference,
  readStillOnlyPreference,
  watchBackgroundMotion,
} from "@/lib/brand/background-motion";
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

/** Browser-local motion preference; blocked storage falls back to the default. */
export function readSavedStillOnly(): boolean {
  return readStillOnlyPreference(() =>
    window.localStorage.getItem(BACKGROUND_STILL_ONLY_KEY)
  );
}

export function saveStillOnly(stillOnly: boolean) {
  try {
    window.localStorage.setItem(
      BACKGROUND_STILL_ONLY_KEY,
      stillOnly ? "1" : "0"
    );
  } catch {
    // Blocked storage: retain the preference in this page only.
  }
  window.dispatchEvent(
    new CustomEvent(BACKGROUND_STILL_ONLY_EVENT, { detail: stillOnly })
  );
}

/**
 * The workspace background the user picked in Settings → Appearance.
 *
 * Sits behind the content (the parent is an isolated stacking context), under a
 * dark veil so text keeps its contrast. A clip only plays when the browser allows
 * motion, the user has not selected stills only, and the connection is not
 * save-data, slow or explicitly metered; otherwise the still frame is used.
 * Nothing renders for "none", the default.
 */
export function BackgroundScene() {
  const [sceneId, setSceneId] = useState("none");
  const [motionOk, setMotionOk] = useState(false);

  useEffect(() => {
    setSceneId(readSavedScene());
    let stillOnly = readSavedStillOnly();
    const motion =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : undefined;
    const connection = (
      navigator as Navigator & { connection?: BackgroundConnection }
    ).connection;
    const observer = watchBackgroundMotion({
      motion,
      connection,
      stillOnly: () => stillOnly,
      onDecision: setMotionOk,
    });

    const onChange = (event: Event) =>
      setSceneId((event as CustomEvent<string>).detail);
    const onStillOnlyChange = (event: Event) => {
      stillOnly = (event as CustomEvent<boolean>).detail === true;
      observer.refresh();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKGROUND_SCENE_KEY) {
        setSceneId(event.newValue ?? "none");
      }
      if (event.key === BACKGROUND_STILL_ONLY_KEY) {
        stillOnly = parseStillOnlyPreference(event.newValue);
        observer.refresh();
      }
    };
    window.addEventListener(BACKGROUND_SCENE_EVENT, onChange);
    window.addEventListener(BACKGROUND_STILL_ONLY_EVENT, onStillOnlyChange);
    window.addEventListener("storage", onStorage);

    return () => {
      window.removeEventListener(BACKGROUND_SCENE_EVENT, onChange);
      window.removeEventListener(
        BACKGROUND_STILL_ONLY_EVENT,
        onStillOnlyChange
      );
      window.removeEventListener("storage", onStorage);
      observer.stop();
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
