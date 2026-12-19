/**
 * Detect recognizable provider credentials, rather than guessing from entropy.
 * The values returned by this module must never be logged.
 */
const patterns: [string, RegExp][] = [
  // First-party bearer keys are hash-only in the MCP key registry. Redact even
  // a Markdown-escaped copy; never duplicate them in the provider vault.
  // The body is exactly 32 base64url characters; an editor may have escaped "_" or "-". A longer
  // run is not one of our keys (the generator never makes one), so it is left alone rather than
  // rewriting an ordinary identifier in stored history.
  [
    "ZOOKA_MCP_KEY",
    /zk\\?_mcp\\?_(?:[A-Za-z0-9]|\\?[-_]){32}(?![A-Za-z0-9_-])/g,
  ],
  [
    "GITHUB_TOKEN",
    /(?:gh[posur]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})/g,
  ],
  ["VERCEL_TOKEN", /vcp_[A-Za-z0-9_-]{20,}/g],
  ["SUPABASE_TOKEN", /sbp_[A-Za-z0-9_-]{20,}/g],
  ["ANTHROPIC_KEY", /sk-ant-[A-Za-z0-9_-]{20,}/g],
  ["STRIPE_KEY", /(?:sk|rk)_live_[A-Za-z0-9]{20,}/g],
  ["OPENAI_KEY", /sk-[A-Za-z0-9_-]{20,}/g],
  ["GROQ_KEY", /gsk_[A-Za-z0-9]{20,}/g],
  ["GEMINI_KEY", /AIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g],
  ["TELEGRAM_TOKEN", /[0-9]{5,15}:[A-Za-z0-9_-]{30,}/g],
  ["JWT", /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
];

export interface DetectedSecret {
  value: string;
  kind: string;
  start: number;
  end: number;
}

/**
 * Credentials ZOOKA itself issues. They are redacted from every chat whatever the workspace's
 * secret-detection setting: they need no vault (the registry keeps only a hash), and a key left
 * in a chat would reach the model, the stored history and exports.
 */
export const FIRST_PARTY_SECRET_KINDS: ReadonlySet<string> = new Set([
  "ZOOKA_MCP_KEY",
]);

export function detectChatSecrets(
  text: string,
  kinds?: ReadonlySet<string>
): DetectedSecret[] {
  const found: DetectedSecret[] = [];
  // Only the requested kinds are matched at all, before overlaps are resolved: filtering after
  // would let a dropped third-party match hide the ZOOKA key it overlapped.
  for (const [kind, pattern] of patterns) {
    if (kinds && !kinds.has(kind)) {
      continue;
    }
    for (const match of text.matchAll(pattern)) {
      found.push({
        kind,
        value: match[0],
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  // A ZOOKA key always wins an overlap (e.g. "task-zk_mcp_…" also looks like "sk-…"): it gets the
  // rotation placeholder and is never stored in the provider vault under another kind.
  const first = found.filter((match) =>
    FIRST_PARTY_SECRET_KINDS.has(match.kind)
  );
  const overlapsFirstParty = (match: DetectedSecret) =>
    !FIRST_PARTY_SECRET_KINDS.has(match.kind) &&
    first.some((key) => match.start < key.end && key.start < match.end);
  for (let i = found.length - 1; i >= 0; i--) {
    const match = found[i];
    if (!overlapsFirstParty(match)) {
      continue;
    }
    // A third-party key glued in front of a ZOOKA key: keep the part before the key if it is a
    // complete credential of its own kind, so it is still vaulted instead of left in clear.
    const keyStart = Math.min(
      ...first
        .filter((key) => match.start < key.end && key.start < match.end)
        .map((key) => key.start)
    );
    const head = text.slice(match.start, keyStart);
    const pattern = patterns.find(([kind]) => kind === match.kind)?.[1];
    if (head && pattern && new RegExp(`^(?:${pattern.source})$`).test(head)) {
      found[i] = { ...match, value: head, end: keyStart };
    } else {
      found.splice(i, 1);
    }
  }
  // Longer matches win: e.g. an Anthropic key is also an OpenAI-shaped key.
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  let end = -1;
  return found.filter((match) => {
    if (match.start < end) {
      return false;
    }
    end = match.end;
    return true;
  });
}

interface Message {
  parts: unknown[];
}
type SaveSecret = (kind: string, value: string) => Promise<string>;

/**
 * Inspect every string in message parts, including tool inputs/outputs, and
 * concatenate text parts for detection so a credential split across parts
 * cannot bypass the detector. Never mutate the caller's messages.
 */
export async function redactChatMessages<T extends Message>(
  messages: T[],
  saveSecret: SaveSecret,
  options: { kinds?: ReadonlySet<string> } = {}
): Promise<T[]> {
  const copies = structuredClone(messages);
  // Only these kinds when the workspace turned detection off (first-party keys); all otherwise.
  const detect = (text: string) => detectChatSecrets(text, options.kinds);
  const found = new Map<string, string>();
  const add = (text: string) => {
    for (const match of detect(text)) {
      found.set(match.value, match.kind);
      if (found.size > 100) {
        throw new Error("unsafe chat input");
      }
    }
  };
  const inspect = (value: unknown, isUrl = false) => {
    if (typeof value === "string") {
      if (isUrl && /^data:/i.test(value)) {
        // Inspect encoded image bytes too; altering a credential inside an image
        // would corrupt it, so refuse that request rather than forwarding it.
        const image = /^data:image\/(?:png|jpeg)(;base64)?,(.*)$/is.exec(value);
        if (!image) {
          // Unknown image encodings are refused only when full detection is on; the first-party
          // pass (detection off) must not start refusing images it never refused before.
          if (options.kinds) {
            return;
          }
          throw new Error("unsafe chat input");
        }
        const bytes = image[1]
          ? Buffer.from(image[2], "base64").toString("latin1")
          : image[2].replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
              String.fromCharCode(Number.parseInt(hex, 16))
            );
        if (detect(bytes).length) {
          throw new Error("unsafe chat input");
        }
      } else {
        add(value);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) {
        inspect(item);
      }
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        // The data: key guard protects the full image scan; the first-party-only pass (detection
        // off) never refused such keys before and does not start now.
        if (detect(key).length || (!options.kinds && /^\s*data:/i.test(key))) {
          throw new Error("unsafe chat input");
        }
        inspect(item, key === "url");
      }
    }
  };
  for (const message of copies) {
    inspect(message.parts);
    const text = message.parts
      .filter((part): part is { type: "text"; text: string } =>
        Boolean(
          part &&
            typeof part === "object" &&
            (part as { type?: unknown }).type === "text" &&
            typeof (part as { text?: unknown }).text === "string"
        )
      )
      .map((part) => part.text)
      .join("");
    add(text);
  }

  const replacements = new Map<string, string>();
  for (const [value, kind] of found) {
    replacements.set(
      value,
      kind === "ZOOKA_MCP_KEY"
        ? "[ZOOKA MCP credential redacted; rotate it in Settings → MCP]"
        : `🔒 $${await saveSecret(kind, value)}`
    );
  }

  const replace = (value: string) => {
    let result = value;
    for (const [secret, replacement] of [...replacements].sort(
      (a, b) => b[0].length - a[0].length
    )) {
      result = result.split(secret).join(replacement);
    }
    return result;
  };
  const transform = (value: unknown, isUrl = false): unknown => {
    if (typeof value === "string") {
      return isUrl && /^data:/i.test(value) ? value : replace(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => transform(item));
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          transform(item, key === "url"),
        ])
      );
    }
    return value;
  };

  return copies.map((message) => {
    const textParts = message.parts.filter(
      (part): part is { type: "text"; text: string } =>
        Boolean(
          part &&
            typeof part === "object" &&
            (part as { type?: unknown }).type === "text" &&
            typeof (part as { text?: unknown }).text === "string"
        )
    );
    const combined = textParts.map((part) => part.text).join("");
    const matches = detect(combined);
    let offset = 0;
    for (const part of textParts) {
      const start = offset;
      const end = start + part.text.length;
      let cursor = start;
      let text = "";
      for (const match of matches) {
        if (match.end <= start || match.start >= end) {
          continue;
        }
        const from = Math.max(start, match.start);
        text += combined.slice(cursor, from);
        if (match.start >= start) {
          text += replacements.get(match.value);
        }
        cursor = Math.min(end, match.end);
      }
      text += combined.slice(cursor, end);
      part.text = text;
      offset = end;
    }
    return { ...message, parts: transform(message.parts) as unknown[] };
  });
}
