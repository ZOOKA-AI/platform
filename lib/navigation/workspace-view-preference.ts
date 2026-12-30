import {
  type WorkspaceNavigationRole,
  workspaceNavigationFor,
} from "@/lib/navigation";
import {
  parseWorkspaceViewPreference,
  partitionWorkspaceViewNavigation,
  resolveWorkspaceViewMode,
  type WorkspaceViewPreference,
} from "@/lib/navigation/workspace-modes";

type StorageReader = Pick<Storage, "getItem">;
type StorageWriter = Pick<Storage, "setItem">;

/** One browser-local presentation value per signed-in account/workspace. */
export function workspaceViewStorageKey(
  userId: string | null | undefined,
  organizationId: string | null | undefined
): string | null {
  if (!userId?.trim() || !organizationId?.trim()) {
    return null;
  }
  // A tuple avoids ambiguity if either identifier contains separators.
  return `zooka:workspace-view:v1:${JSON.stringify([userId, organizationId])}`;
}

/** Calls the storage getter inside try, including browsers that deny access. */
export function loadWorkspaceViewPreference(
  key: string,
  getStorage: () => StorageReader
): WorkspaceViewPreference {
  try {
    return parseWorkspaceViewPreference(getStorage().getItem(key));
  } catch {
    return "auto";
  }
}

export function saveWorkspaceViewPreference(
  key: string,
  value: WorkspaceViewPreference,
  getStorage: () => StorageWriter
): boolean {
  try {
    getStorage().setItem(key, parseWorkspaceViewPreference(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * The Home panel is intentionally conservative: no platform-admin shortcuts,
 * even for an administrator, and no entitled assistant link if the plan
 * disallows it. The full WorkspaceLauncher remains the canonical menu.
 */
export function workspaceHomeView({
  activeNavigationId,
  canUseAgentMode,
  isGuest,
  preference,
  role,
}: {
  activeNavigationId: string | null | undefined;
  canUseAgentMode: boolean;
  isGuest: boolean;
  preference: WorkspaceViewPreference;
  role: WorkspaceNavigationRole;
}) {
  const permitted =
    !isGuest && (role === "owner" || role === "admin" || role === "member")
      ? workspaceNavigationFor(false, role).filter(
          (item) => item.id !== "work-assistant" || canUseAgentMode
        )
      : [];
  const mode = resolveWorkspaceViewMode(
    preference,
    activeNavigationId,
    permitted
  );
  return {
    mode,
    shortcuts: partitionWorkspaceViewNavigation(mode, permitted).preferred,
  };
}
