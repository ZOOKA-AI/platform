import { classifyToolOutput } from "@/lib/ai/execution-status";
import { draftSources, matchesSource } from "@/lib/ai/tools/exclusions";

interface Result {
  toolName: string;
  input?: unknown;
  output?: unknown;
}

export interface DocumentEvidence {
  excerpts: string;
  facts: { field: "schedule" | "output"; value: string }[];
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
    const excerpt: Record<string, unknown> = { tool: toolName };
    for (const key of [
      "title",
      "path",
      "number",
      "headSha",
      "state",
      "url",
      "content",
    ]) {
      const value = data[key];
      if (typeof value === "string" || typeof value === "number") {
        excerpt[key] = value;
      }
    }
    excerpts.push(
      JSON.stringify(excerpt).slice(0, Math.floor(12_000 / sources.length))
    );
  }
  return { facts, excerpts: excerpts.join("\n") };
}

// Only call with the matching server-stored assistant row. Client submissions
// and previous turns cannot supply facts on an approval continuation.
export function storedDocumentEvidence(text: string, parts: unknown) {
  if (!Array.isArray(parts)) {
    return;
  }
  return collectDocumentEvidence(
    text,
    parts.flatMap((part: unknown) => {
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
