"use client";

import { Check } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";

import { readSavedScene, saveScene } from "@/components/brand/background-scene";
import { BACKGROUND_SCENES, sceneMedia } from "@/lib/brand/background-scenes";

/** Settings → Appearance: pick the workspace background. Saved in this browser only. */
export function BackgroundChoice({ lang }: { lang: "ar" | "en" }) {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => setCurrent(readSavedScene()), []);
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
      <p className="text-muted-foreground mt-2 text-xs">
        {ar
          ? "تُحفظ في هذا المتصفح فقط. الفيديو لا يعمل عند تفعيل تقليل الحركة أو توفير البيانات، وتظهر صورة ثابتة بدلًا منه."
          : "Saved in this browser only. Clips do not play with reduced motion or data saver on; a still image shows instead."}
      </p>
    </fieldset>
  );
}
