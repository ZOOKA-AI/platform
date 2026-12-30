/** QR payloads are navigation only. Never encode a bearer, invitation, or credential. */
export const QR_ORIGIN = "https://zooka-ai.com";

export const PUBLIC_QR_LINKS = [
  { id: "zooka", ar: "وكالة زوكا", en: "ZOOKA agency", path: "/social" },
  { id: "royal", ar: "رويال", en: "Royal", path: "/links/royal" },
  { id: "abrar", ar: "أبرار", en: "Abrar", path: "/links/abrar" },
  { id: "quran", ar: "القرآن", en: "Quran", path: "/links/quran" },
  { id: "zekr", ar: "ذكر", en: "Zekr", path: "/links/zekr" },
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type WorkspaceQrKind = "agent" | "project";
const PATHS = {
  agent: "/workspace/agents",
  project: "/workspace/projects",
} as const;

export interface QrDestination {
  kind: WorkspaceQrKind | "public" | "telegram" | "discord" | "whatsapp";
  /** Same-origin relative destination for internal links. */
  href: string;
  /** Canonical public payload shown before the user chooses to open it. */
  display: string;
  external: boolean;
}

export function workspaceQrLink(
  kind: WorkspaceQrKind,
  id: string
): string | null {
  if (!UUID.test(id)) {
    return null;
  }
  return `${QR_ORIGIN}${PATHS[kind]}#${kind}-${id.toLowerCase()}`;
}

export function workspaceQrId(
  hash: string,
  kind: WorkspaceQrKind
): string | null {
  const prefix = `#${kind}-`;
  if (!hash.startsWith(prefix)) {
    return null;
  }
  const id = hash.slice(prefix.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}

/** Resolve only against the authenticated current workspace's already loaded list. */
export function resolveWorkspaceQrId(
  hash: string,
  kind: WorkspaceQrKind,
  rows: readonly { id: string }[]
): string | null {
  const id = workspaceQrId(hash, kind);
  return id === null ? null : (rows.find((row) => row.id === id)?.id ?? null);
}

function external(
  kind: "telegram" | "discord" | "whatsapp",
  url: URL
): QrDestination {
  return { kind, href: url.href, display: url.href, external: true };
}

/**
 * Strict allowlist: exact HTTPS hosts, no query strings, userinfo, ports,
 * redirect URLs, invite tokens, or arbitrary protocols. A scan is never a
 * connect/authorize/execute action, even for an allowed URL.
 */
export function parseWorkspaceQr(raw: string): QrDestination | null {
  const value = raw.trim();
  const forbiddenCharacter = Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 32 || code === 127 || character === "\\";
  });
  if (!value || value.length > 256 || forbiddenCharacter) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    // Reject even empty query syntax and URL normalizations such as /../.
    value.includes("?") ||
    !value.startsWith(`${url.origin}/`) ||
    value !== url.href
  ) {
    return null;
  }
  if (
    url.origin === QR_ORIGIN ||
    url.origin === "https://platform.zooka-ai.com"
  ) {
    if (
      !url.hash &&
      PUBLIC_QR_LINKS.some((entry) => entry.path === url.pathname)
    ) {
      return {
        kind: "public",
        href: url.pathname,
        display: `${QR_ORIGIN}${url.pathname}`,
        external: false,
      };
    }
    for (const kind of ["agent", "project"] as const) {
      if (url.pathname !== PATHS[kind]) {
        continue;
      }
      const id = workspaceQrId(url.hash, kind);
      if (!id) {
        return null;
      }
      const href = `${PATHS[kind]}#${kind}-${id}`;
      return { kind, href, display: `${QR_ORIGIN}${href}`, external: false };
    }
    return null;
  }
  if (url.hash) {
    return null;
  }
  if (
    url.origin === "https://t.me" &&
    /^\/[A-Za-z][A-Za-z0-9_]{1,28}bot$/i.test(url.pathname)
  ) {
    return external("telegram", url);
  }
  // Directory only, never bot OAuth authorization/invite with permissions.
  if (
    url.origin === "https://discord.com" &&
    /^\/application-directory\/[0-9]{17,20}$/.test(url.pathname)
  ) {
    return external("discord", url);
  }
  // Public business/chat links only: no message text is included or sent.
  if (
    url.origin === "https://wa.me" &&
    /^\/[1-9][0-9]{6,14}$/.test(url.pathname)
  ) {
    return external("whatsapp", url);
  }
  return null;
}
