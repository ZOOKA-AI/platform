export const categories = ["task", "approval", "integration"] as const;
export type Category = (typeof categories)[number];
export interface InboxItem {
  id: string;
  category: Category;
  state: "completed" | "failed" | "pending" | "expired" | "error";
  title: string | null;
  date: string | null;
}
export interface Inbox {
  userId: string;
  organizationId: string;
  items: InboxItem[];
  unavailable: Category[];
}
export interface InboxSettings {
  read: string[];
  muted: Category[];
}
export function inboxKey(userId: string, organizationId: string) {
  return `zooka:inbox:v1:${JSON.stringify([userId, organizationId])}`;
}
export function parseSettings(value: string | null): InboxSettings {
  try {
    const data = JSON.parse(value ?? "null");
    if (data && Array.isArray(data.read) && Array.isArray(data.muted)) {
      return {
        read: data.read
          .filter((v: unknown) => typeof v === "string" && v.length <= 128)
          .slice(0, 300),
        muted: categories.filter((c) => data.muted.includes(c)),
      };
    }
  } catch {
    // Corrupt or unavailable browser storage should never hide a new alert.
  }
  return { read: [], muted: [] };
}
export function markRead(
  settings: InboxSettings,
  ids: string[],
  read = true
): InboxSettings {
  return {
    ...settings,
    read: read
      ? [...new Set([...ids, ...settings.read])].slice(0, 300)
      : settings.read.filter((id) => !ids.includes(id)),
  };
}
export function mergeInbox(rows: InboxItem[]) {
  const newestFirst = [...rows].sort((a, b) =>
    (b.date ?? "").localeCompare(a.date ?? "")
  );
  const seen = new Set<string>();
  return newestFirst.filter((row) => {
    if (seen.has(row.id)) {
      return false;
    }
    seen.add(row.id);
    return true;
  });
}
