import { classifyToolOutput } from "@/lib/ai/execution-status";
import { draftSources, matchesSource } from "@/lib/ai/tools/exclusions";
import { detectChatSecrets } from "@/lib/chat-secret-detection";

interface Result {
  toolName: string;
  input?: unknown;
  output?: unknown;
}

export interface DocumentEvidence {
  excerpts: string;
  facts: { field: "schedule" | "output" | "display"; value: string }[];
}

function scrub(value: string) {
  let start = 0;
  const pieces: string[] = [];
  for (const match of detectChatSecrets(value)) {
    pieces.push(value.slice(start, match.start), "[redacted]");
    start = match.end;
  }
  return pieces.join("") + value.slice(start);
}

// Limit the encoded record for each source independently. Clip content
// before serialization, preserving valid JSON and a slot for every source.
function encodeExcerpt(
  tool: string,
  data: Record<string, unknown>,
  limit: number
) {
  const record: Record<string, string | number | boolean> = { tool };
  for (const key of ["title", "path", "number", "headSha", "state", "url"]) {
    const value = data[key];
    if (typeof value === "number") {
      record[key] = value;
    } else if (typeof value === "string") {
      record[key] = scrub(key === "url" ? value.split(/[?#]/)[0] : value).slice(
        0,
        512
      );
    }
  }
  if (typeof data.content === "string") {
    const content = scrub(data.content);
    record.content = content.slice(0, limit);
    if (content.length > limit) {
      record.truncated = true;
    }
    while (record.content.length && JSON.stringify(record).length > limit) {
      record.truncated = true;
      record.content = record.content.slice(
        0,
        Math.floor(record.content.length * 0.9)
      );
    }
    if (!record.content.trim()) {
      return;
    }
  }
  const json = JSON.stringify(record);
  return json.length <= limit ? json : undefined;
}

function literalSchedule(content: string) {
  try {
    const config: unknown = JSON.parse(content);
    if (
      !config ||
      typeof config !== "object" ||
      !("crons" in config) ||
      !Array.isArray(config.crons) ||
      config.crons.length !== 1
    ) {
      return;
    }
    const value: unknown = config.crons[0]?.schedule;
    if (
      typeof value === "string" &&
      /^[\d*,/-]+(?: [\d*,/-]+){4}$/.test(value)
    ) {
      return value;
    }
  } catch {
    // Clipped or non-JSON input is not a source for a literal.
  }
}

// Static literals only. Never evaluate source code or infer a runtime setting.
function literalOutput(content: string) {
  const candidates = [
    ...content
      .replace(/\/\*[\s\S]*?\*\//gu, "")
      .matchAll(
        /^[ \t]*(?:\?[ \t]*)?(?:\{[ \t]*)?["']?output["']?\s*:\s*["'](standalone|export)["'](?:\s+as const)?\s*[,}]/gmu
      ),
  ];
  return candidates.length === 1 ? candidates[0][1] : undefined;
}

// Read a simple property from a static manifest. Keep quoted strings intact
// while skipping comments. Never import or evaluate a repository file.
function displayLiteral(content: string) {
  const tokens = content
    .match(
      /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\.\.\.|[\w$]+|[^\s]/gu
    )
    ?.filter((token) => !token.startsWith("//") && !token.startsWith("/*"));
  if (!tokens || tokens.includes("...") || tokens.includes("`")) {
    return;
  }
  const keys = tokens.flatMap((token, index) =>
    ["display", '"display"', "'display'"].includes(token) &&
    tokens[index + 1] === ":"
      ? [index]
      : []
  );
  if (keys.length !== 1) {
    return;
  }
  const index = keys[0];
  if (
    (index && !["{", ","].includes(tokens[index - 1])) ||
    (tokens[index + 3] && !["}", ","].includes(tokens[index + 3]))
  ) {
    return;
  }
  return /^(["'])(standalone|browser|minimal-ui|fullscreen)\1$/.exec(
    tokens[index + 2]
  )?.[2];
}

function requestedFact(text: string, path: unknown, content: unknown) {
  if (typeof path !== "string" || typeof content !== "string") {
    return;
  }
  if (
    /(?:^|\/)vercel\.json$/.test(path) &&
    /\b(?:schedule|cron[s]?)\b|الجدول|التوقيت|الجدولة|موعد التشغيل/iu.test(text)
  ) {
    return { field: "schedule" as const, value: literalSchedule(content) };
  }
  if (
    /(?:^|\/)manifest\.(?:ts|js|json|webmanifest)$/.test(path) &&
    /\bdisplay\b|وضع العرض|نمط العرض/iu.test(text)
  ) {
    return { field: "display" as const, value: displayLiteral(content) };
  }
  if (
    /(?:^|\/)next\.config\.[cm]?[jt]s$/.test(path) &&
    /\boutput\b|نمط الإخراج|وضع الإخراج/iu.test(text)
  ) {
    return { field: "output" as const, value: literalOutput(content) };
  }
}

export function collectDocumentEvidence(
  text: string,
  results: readonly Result[]
): DocumentEvidence | undefined {
  const sources = draftSources(text);
  if (!sources?.length) {
    return;
  }
  const facts: DocumentEvidence["facts"] = [];
  const excerpts: string[] = [];
  for (const source of sources) {
    const matches = results.filter((r) =>
      matchesSource(source, r.toolName, r.input)
    );
    if (matches.length !== 1) {
      return;
    }
    const { toolName, output } = matches[0];
    if (
      !output ||
      typeof output !== "object" ||
      classifyToolOutput(output).status !== "SUCCESS"
    ) {
      return;
    }
    const data = output as Record<string, unknown>;
    if (!source.verified(data)) {
      return;
    }
    const fact =
      toolName === "readGitHubFile"
        ? requestedFact(text, data.path, data.content)
        : undefined;
    if (fact) {
      if (!fact.value) {
        return;
      }
      facts.push({ field: fact.field, value: fact.value });
    }
    const excerpt = encodeExcerpt(
      toolName,
      data,
      Math.floor((12_000 - sources.length + 1) / sources.length)
    );
    if (!excerpt) {
      return;
    }
    excerpts.push(excerpt);
  }
  return { facts, excerpts: excerpts.join("\n") };
}

// Only call with the matching server-stored assistant row. Client submissions
// and previous turns cannot supply facts on an approval continuation.
export function storedDocumentEvidence(text: string, parts: unknown) {
  if (!Array.isArray(parts)) {
    return;
  }
  const boundary = parts.findIndex(
    (part) => part?.type === "tool-updateDocument"
  );
  const prior = boundary < 0 ? parts : parts.slice(0, boundary);
  return collectDocumentEvidence(
    text,
    prior.flatMap((part: unknown) => {
      if (
        !part ||
        typeof part !== "object" ||
        !("type" in part) ||
        typeof part.type !== "string" ||
        !part.type.startsWith("tool-") ||
        !("state" in part) ||
        part.state !== "output-available" ||
        !("output" in part) ||
        !("input" in part)
      ) {
        return [];
      }
      return [
        {
          toolName: part.type.slice(5),
          input: part.input,
          output: part.output,
        },
      ];
    })
  );
}
