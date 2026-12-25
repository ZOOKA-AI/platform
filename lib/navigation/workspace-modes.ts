/**
 * Workspace presentation presets. These are NOT agent modes or permissions.
 * Always pass the navigation list already filtered by workspaceNavigationFor.
 * The presets never construct tool URLs or request capabilities, tools, or execution.
 */
/** Fixed, same-origin presentation entry on the existing Workspace Home route. */
export const WORKSPACE_VIEW_HOME_ANCHOR = "workspace-view";
export const WORKSPACE_VIEW_HOME_HREF =
  `/workspace/home#${WORKSPACE_VIEW_HOME_ANCHOR}` as const;

/** Reveal a native details panel only from this fixed fragment. No navigation. */
export function revealWorkspaceViewPanel(
  hash: string,
  panel: { open: boolean } | null
): boolean {
  if (hash !== `#${WORKSPACE_VIEW_HOME_ANCHOR}` || !panel) {
    return false;
  }
  panel.open = true;
  return true;
}

export const workspaceViewModes = [
  {
    id: "chat",
    labelAr: "المحادثة",
    labelEn: "Chat",
    preferred: ["chat", "work-assistant", "skills", "documents"],
  },
  {
    id: "robot",
    labelAr: "زوكا روبوت",
    labelEn: "Zooka Robot",
    preferred: [
      "agents",
      "operations-agent",
      "commander",
      "agent-commands",
      "skills",
      "actions",
    ],
  },
  {
    id: "developer",
    labelAr: "المطور",
    labelEn: "Developer",
    preferred: [
      "projects",
      "live-browser",
      "browser",
      "documents",
      "skills",
      "agent-commands",
    ],
  },
  {
    id: "studio",
    labelAr: "الاستوديو",
    labelEn: "Studio",
    preferred: ["studio", "workspace-studio", "media-studio", "tv", "projects"],
  },
  {
    id: "automation",
    labelAr: "الأتمتة",
    labelEn: "Automation",
    preferred: [
      "schedules",
      "integrations",
      "channels",
      "mcp",
      "n8n-admin",
      "actions",
    ],
  },
  {
    id: "business",
    labelAr: "مدير الأعمال",
    labelEn: "Business manager",
    preferred: [
      "launch",
      "leads",
      "quotes",
      "documents",
      "projects",
      "mail",
      "social",
    ],
  },
] as const;

export type WorkspaceViewMode = (typeof workspaceViewModes)[number]["id"];
export type WorkspaceViewPreference = WorkspaceViewMode | "auto";
interface NavigationEntry {
  id: string;
}

/** Parse only a local display preference, never a permission from storage. */
export function parseWorkspaceViewPreference(
  value: unknown
): WorkspaceViewPreference {
  const mode = workspaceViewModes.find((entry) => entry.id === value);
  return mode?.id ?? "auto";
}

/** Auto selects presentation from the current, already-authorized page only. */
export function resolveWorkspaceViewMode(
  preference: unknown,
  activeNavigationId: string | null | undefined,
  permitted: readonly NavigationEntry[]
): WorkspaceViewMode {
  const parsed = parseWorkspaceViewPreference(preference);
  if (parsed !== "auto") {
    return parsed;
  }
  if (!permitted.some((item) => item.id === activeNavigationId)) {
    return "chat";
  }
  // Ambiguous items (such as projects) keep the first preset's display priority.
  return (
    workspaceViewModes.find((mode) =>
      mode.preferred.some((id) => id === activeNavigationId)
    )?.id ?? "chat"
  );
}

/**
 * Return original, already-permitted entries by reference. Explicit user pins
 * come first; mode shortcuts follow; other existing tools stay available.
 */
export function partitionWorkspaceViewNavigation<T extends NavigationEntry>(
  mode: WorkspaceViewMode,
  permitted: readonly T[],
  pins: readonly string[] = []
): { preferred: T[]; more: T[] } {
  const preset = workspaceViewModes.find((entry) => entry.id === mode);
  const byId = new Map(permitted.map((item) => [item.id, item]));
  const preferredIds = new Set([...pins, ...(preset?.preferred ?? [])]);
  const preferred = [...preferredIds].flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
  const more = permitted.filter((item) => !preferredIds.has(item.id));
  return { preferred, more };
}
