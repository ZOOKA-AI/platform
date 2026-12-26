"use client";

import { Check } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";

import {
  readSavedScene,
  readSavedStillOnly,
  saveScene,
  saveStillOnly,
} from "@/components/brand/background-scene";
import {
  BACKGROUND_STILL_ONLY_EVENT,
  BACKGROUND_STILL_ONLY_KEY,
  parseStillOnlyPreference,
} from "@/lib/brand/background-motion";
import {
  BACKGROUND_SCENE_KEY,
  BACKGROUND_SCENES,
  sceneMedia,
} from "@/lib/brand/background-scenes";

/** Settings → Appearance: pick the workspace background. Saved in this browser only. */
export function BackgroundChoice({ lang }: { lang: "ar" | "en" }) {
  const [current, setCurrent] = useState<string | null>(null);
  const [stillOnly, setStillOnly] = useState<boolean | null>(null);
  useEffect(() => {
    setCurrent(readSavedScene());
    setStillOnly(readSavedStillOnly());
    const onChange = (event: Event) =>
      setStillOnly((event as CustomEvent<boolean>).detail === true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKGROUND_SCENE_KEY) {
        setCurrent(readSavedScene());
      }
      if (event.key === BACKGROUND_STILL_ONLY_KEY) {
        setStillOnly(parseStillOnlyPreference(event.newValue));
      }
    };
    window.addEventListener(BACKGROUND_STILL_ONLY_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(BACKGROUND_STILL_ONLY_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const ar = lang === "ar";

  return (
    <fieldset className="mt-4 border-0 p-0">
      <legend className="mb-2 text-sm font-medium">
        {ar ? "خلفية مساحة العمل" : "Workspace background"}
      </legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
        {BACKGROUND_SCENES.map((scene) => {
          const media = sceneMedia(scene);
          const active = current === scene.id;
          return (
            <button
              aria-pressed={active}
              className={`group focus-visible:ring-ring relative overflow-hidden rounded-lg border text-start transition-colors focus-visible:ring-2 focus-visible:outline-none ${active ? "border-primary ring-primary ring-1" : "border-border hover:border-primary/60"}`}
              data-testid={`bg-scene-${scene.id}`}
              key={scene.id}
              onClick={() => {
                saveScene(scene.id);
                setCurrent(scene.id);
              }}
              type="button"
            >
              <span className="relative block aspect-[4/5] w-full bg-[#0D1324]">
                {media ? (
                  <Image
                    alt=""
                    className="size-full object-cover"
                    decoding="async"
                    fill
                    loading="lazy"
                    src={media.thumb}
                    unoptimized
                  />
                ) : null}
              </span>
              <span className="flex items-center gap-1 px-2 py-1.5 text-xs">
                {active ? (
                  <Check aria-hidden="true" className="text-primary size-3.5" />
                ) : null}
                {ar ? scene.ar : scene.en}
              </span>
            </button>
          );
        })}
      </div>
      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-3">
        <input
          checked={stillOnly ?? false}
          className="accent-primary focus-visible:ring-ring size-5 shrink-0 focus-visible:ring-2"
          data-testid="bg-still-only"
          disabled={stillOnly === null}
          onChange={(event) => {
            const next = event.target.checked;
            saveStillOnly(next);
            setStillOnly(next);
          }}
          type="checkbox"
        />
        <span className="space-y-1">
          <span className="block text-sm font-medium">
            {ar ? "صور ثابتة فقط" : "Still images only"}
          </span>
          <span className="text-muted-foreground block text-xs">
            {ar
              ? "اعرض الصورة الثابتة بدل مقاطع الخلفية، دون تغيير اختيارك."
              : "Show a still image instead of background clips, without changing your chosen scene."}
          </span>
        </span>
      </label>
      <p className="text-muted-foreground mt-2 text-xs">
        {ar
          ? "تُحفظ الخلفية وهذا الخيار في هذا المتصفح فقط، أو مؤقتًا إذا منع التخزين. يُوقَف الفيديو أيضًا عند تقليل الحركة أو توفير البيانات أو الاتصال المحدود أو البطيء إذا أبلغ المتصفح عنها."
          : "The scene and this option are saved in this browser only, or temporarily if storage is blocked. Clips also stay off when the browser reports reduced motion, data saving or a metered/slow connection."}
      </p>
    </fieldset>
  );
}
