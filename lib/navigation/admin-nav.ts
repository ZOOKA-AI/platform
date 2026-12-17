import {
  type WorkspaceNavigationRole,
  workspaceNavigationFor,
} from "../navigation";

/**
 * The admin-only slice of the sidebar.
 *
 * Extracted from the component for one reason: the visibility rule is a security boundary, not styling.
 * A pure function can be tested for every role (including a missing role, which is what an unauthenticated
 * render looks like), while an inline `role === "owner" &&` inside JSX can only be checked by eye.
 */
export interface AdminNavItem {
  href: string;
  labelEn: string;
  labelAr: string;
}

export type AdminNavRole = WorkspaceNavigationRole;

/** Owner and admin only. Members, guests and anonymous renders get nothing. */
export function adminNavItems(role: AdminNavRole): AdminNavItem[] {
  const item = workspaceNavigationFor(false, role).find(
    (entry) => entry.id === "n8n-admin"
  );
  return item
    ? [{ href: item.href, labelEn: item.labelEn, labelAr: item.labelAr }]
    : [];
}

export function adminNavSectionLabel(isArabic: boolean): string {
  return isArabic ? "الإدارة" : "Admin";
}
