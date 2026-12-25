"use client";

import { useId } from "react";
import type { Lang } from "@/lib/i18n";
import {
  type WorkspaceViewPreference,
  workspaceViewModes,
} from "@/lib/navigation/workspace-modes";

export function WorkspaceViewModeSelector({
  lang,
  onChange,
  value,
}: {
  lang: Lang;
  onChange: (preference: WorkspaceViewPreference) => void;
  value: WorkspaceViewPreference;
}) {
  const groupId = useId();
  const ar = lang === "ar";
  const choices = [
    { id: "auto" as const, labelAr: "تلقائي", labelEn: "Automatic" },
    ...workspaceViewModes,
  ];
  return (
    <fieldset
      aria-describedby={`${groupId}-description`}
      className="min-w-0 space-y-2"
      data-testid="workspace-view-mode-selector"
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
    >
      <legend className="text-foreground text-sm font-semibold">
        {ar ? "طريقة العرض" : "Workspace view"}
      </legend>
      <p className="text-muted-foreground text-xs" id={`${groupId}-description`}>
        {ar
          ? "يغيّر العرض والاختصارات فقط؛ لا يشغّل الوكيل أو يغيّر الصلاحيات."
          : "Changes navigation and shortcuts only; does not run agents or change permissions."}
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {choices.map((choice) => (
          <label
            className="relative min-w-0 cursor-pointer"
            key={choice.id}
          >
            <input
              checked={value === choice.id}
              className="peer sr-only"
              name={groupId}
              onChange={() => onChange(choice.id)}
              type="radio"
              value={choice.id}
            />
            <span className="border-border bg-card text-foreground peer-checked:border-primary peer-checked:bg-primary/10 peer-focus-visible:ring-ring flex min-h-11 items-center justify-center rounded-xl border px-2 py-2 text-center text-xs font-medium break-words peer-focus-visible:ring-2">
              {ar ? choice.labelAr : choice.labelEn}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
