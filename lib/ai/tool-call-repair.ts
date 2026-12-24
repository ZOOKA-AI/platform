import type { LanguageModelV3ToolCall } from "@ai-sdk/provider";
import { InvalidToolInputError } from "ai";

/**
 * One repair attempt for a tool call whose input did not parse or match its schema.
 *
 * Production 7 days to 2026-12-12: groq/gpt-oss-20b failed whole replies with
 * AI_InvalidToolInputError. Open models commonly wrap the JSON in a code fence, leave a trailing
 * comma, double-encode it as a string, or send `null` for an optional field the schema wants
 * omitted. Those are mechanical and fixed here without another model call; the SDK validates the
 * repaired input against the tool's schema again, so nothing invalid can pass. An unknown tool name
 * is not repaired here (`recoverUnknownTool` handles it), and anything still broken is returned as
 * null so the SDK reports it exactly as before.
 */

function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripNulls);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== null)
        .map(([key, item]) => [key, stripNulls(item)])
    );
  }
  return value;
}

export function repairToolInputText(input: string): string | null {
  let text = (input ?? "").trim();
  if (text === "" || text === "null") {
    return "{}";
  }
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced) {
    text = fenced[1].trim();
  }
  const tryParse = (
    candidate: string
  ): { ok: true; value: unknown } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      return { ok: false };
    }
  };
  let attempt = tryParse(text);
  if (!attempt.ok) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      text = text.slice(start, end + 1);
    }
    // Trailing commas before a closing brace or bracket.
    text = text.replace(/,\s*([}\]])/g, "$1");
    attempt = tryParse(text);
  }
  if (!attempt.ok) {
    return null;
  }
  let parsed: unknown = attempt.value;
  // A double-encoded object: "{\"a\":1}".
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return JSON.stringify(stripNulls(parsed));
}

export async function repairToolCallInput({
  toolCall,
  error,
}: {
  toolCall: LanguageModelV3ToolCall;
  error: unknown;
}): Promise<LanguageModelV3ToolCall | null> {
  if (!InvalidToolInputError.isInstance(error)) {
    return null;
  }
  const repaired = repairToolInputText(toolCall.input);
  if (repaired === null || repaired === toolCall.input) {
    return null;
  }
  console.info(
    JSON.stringify({
      event: "tool_call_input_repaired",
      tool: toolCall.toolName,
    })
  );
  return { ...toolCall, input: repaired };
}
