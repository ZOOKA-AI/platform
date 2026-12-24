import { type CodeOrigin, prepareCodeImport } from "@/lib/chat/code-import";

// The text library has no separate metadata column. The source, digest and
// file name travel together in the revision title, never in the original bytes.
// 120 filename characters + a suffix of at most 80 fits the 200 character cap.
const TITLE = /^(.{1,120}) \[(file|paste|edit) SHA256=([a-f0-9]{64})\]$/u;
export function codeRevisionInfo(title: string) {
  const match = TITLE.exec(title);
  return match
    ? { name: match[1], origin: match[2] as CodeOrigin, digest: match[3] }
    : null;
}

export async function codeRevisionTitle(
  name: string,
  content: string,
  origin: CodeOrigin
) {
  const bytes = new TextEncoder().encode(content);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const digest = Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join(
    ""
  );
  return `${name} [${origin} SHA256=${digest}]`;
}

export async function verifiedCodeRevision(title: string, content: string) {
  const info = codeRevisionInfo(title);
  if (!info || typeof content !== "string") {
    return null;
  }
  try {
    prepareCodeImport(info.name, content);
    return title === (await codeRevisionTitle(info.name, content, info.origin))
      ? info
      : null;
  } catch {
    return null;
  }
}
