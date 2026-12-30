"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { WorkspaceViewModeSelector } from "@/components/workspace-view-mode-selector";
import type { Lang } from "@/lib/i18n";
import type { WorkspaceNavigationRole } from "@/lib/navigation";
import {
  revealWorkspaceViewPanel,
  WORKSPACE_VIEW_HOME_ANCHOR,
  type WorkspaceViewPreference,
  workspaceViewModes,
} from "@/lib/navigation/workspace-modes";
import {
  loadWorkspaceViewPreference,
  saveWorkspaceViewPreference,
  workspaceHomeView,
  workspaceViewStorageKey,
} from "@/lib/navigation/workspace-view-preference";

interface PanelProps {
  canUseAgentMode: boolean;
  isGuest: boolean;
  lang: Lang;
  organizationId: string | null;
  role: WorkspaceNavigationRole;
  userId: string;
}

export function WorkspaceViewHomePanel(props: PanelProps) {
  const key = workspaceViewStorageKey(props.userId, props.organizationId);
  if (!key || props.isGuest || !props.role) {
    return null;
  }
  // A different account/workspace remounts state before reading any preference.
  return <ScopedWorkspaceViewHomePanel {...props} key={key} storageKey={key} />;
}

function ScopedWorkspaceViewHomePanel({
  canUseAgentMode,
  isGuest,
  lang,
  role,
  storageKey,
}: PanelProps & { storageKey: string }) {
  const [preference, setPreference] = useState<WorkspaceViewPreference>("auto");
  const [saved, setSaved] = useState<boolean | null>(null);
  const panelRef = useRef<HTMLDetailsElement>(null);
  const ar = lang === "ar";

  useEffect(() => {
    function reloadPreference() {
      setPreference(
        loadWorkspaceViewPreference(storageKey, () => window.localStorage)
      );
      setSaved(null);
    }
    function syncPreference(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) {
        reloadPreference();
      }
    }

    reloadPreference();
    window.addEventListener("storage", syncPreference);
    return () => window.removeEventListener("storage", syncPreference);
  }, [storageKey]);

  useEffect(() => {
    function revealFromLink() {
      revealWorkspaceViewPanel(window.location.hash, panelRef.current);
    }
    revealFromLink();
    window.addEventListener("hashchange", revealFromLink);
    return () => window.removeEventListener("hashchange", revealFromLink);
  }, []);

  function selectPreference(next: WorkspaceViewPreference) {
    setPreference(next);
    setSaved(
      saveWorkspaceViewPreference(storageKey, next, () => window.localStorage)
    );
  }

  const { mode, shortcuts } = workspaceHomeView({
    activeNavigationId: "home",
    canUseAgentMode,
    isGuest,
    preference,
    role,
  });
  const preset = workspaceViewModes.find((entry) => entry.id === mode);
  const modeLabel = ar ? preset?.labelAr : preset?.labelEn;
  const effectiveLabel =
    preference === "auto"
      ? ar
        ? `تلقائي · ${modeLabel}`
        : `Automatic · ${modeLabel}`
      : modeLabel;

  return (
    <details
      className="border-border bg-card text-card-foreground mt-3 max-w-2xl min-w-0 scroll-mt-4 rounded-xl border p-3"
      data-testid="workspace-view-home-panel"
      dir={ar ? "rtl" : "ltr"}
      id={WORKSPACE_VIEW_HOME_ANCHOR}
      lang={lang}
      ref={panelRef}
    >
      <summary className="focus-visible:ring-ring cursor-pointer text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none">
        {ar ? "طريقة عرض مساحة العمل" : "Workspace view"} · {effectiveLabel}
      </summary>
      <div className="mt-3 space-y-3">
        <WorkspaceViewModeSelector
          lang={lang}
          onChange={selectPreference}
          value={preference}
        />
        <p aria-live="polite" className="text-muted-foreground text-xs">
          {saved === false
            ? ar
              ? "تُطبق الطريقة الآن، لكن تعذّر حفظها في هذا المتصفح."
              : "View changed for this page, but browser storage is unavailable."
            : ar
              ? "تُحفظ الطريقة في هذا المتصفح لكل حساب ومساحة عمل."
              : "View preference is saved in this browser per account and workspace."}
        </p>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {shortcuts.map((item) => (
            <li className="min-w-0" key={item.id}>
              <Link
                className="border-border hover:bg-muted focus-visible:ring-ring flex min-h-11 items-center gap-2 rounded-lg border px-2 py-2 text-xs focus-visible:ring-2 focus-visible:outline-none"
                href={item.href}
                prefetch={false}
              >
                <item.icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 break-words">
                  {ar ? item.labelAr : item.labelEn}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {/* A document navigation loads the QR page camera policy even when
            this workspace page was served with camera disabled. */}
        <a
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-xs focus-visible:ring-2 focus-visible:outline-none"
          href="/workspace/agents#qr-center"
        >
          {ar ? "مركز رموز QR والوكلاء" : "Agent and QR center"}
        </a>
        <p className="text-muted-foreground text-xs">
          {ar
            ? "كل الصفحات الأخرى متاحة في قائمة أدوات مساحة العمل."
            : "All other pages remain in the existing workspace tools menu."}
        </p>
      </div>
    </details>
  );
}
