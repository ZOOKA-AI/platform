import type {
  LanguageModelV3Prompt,
  LanguageModelV3ToolCallPart,
  LanguageModelV3ToolResultPart,
} from "@ai-sdk/provider";

type ToolPart = LanguageModelV3ToolCallPart | LanguageModelV3ToolResultPart;

function invalidName(part: ToolPart) {
  return part.toolName.length === 0 || /[^a-zA-Z0-9_.-]/.test(part.toolName);
}

// The SDK can carry an unknown tool's original name from a saved conversation
// or from the previous step. OpenAI rejects the entire prompt for an invalid name.
export function openAIToolHistory(
  prompt: LanguageModelV3Prompt
): LanguageModelV3Prompt {
  const needsRepair = prompt.some(
    (message) =>
      (message.role === "assistant" || message.role === "tool") &&
      message.content.some(
        (part) =>
          (part.type === "tool-call" || part.type === "tool-result") &&
          invalidName(part)
      )
  );
  if (!needsRepair) {
    return prompt;
  }

  const latest = new Map<string, ToolPart[]>();
  const affected = new Set<ToolPart[]>();
  for (const message of prompt) {
    if (message.role !== "assistant" && message.role !== "tool") {
      continue;
    }
    for (const part of message.content) {
      if (part.type !== "tool-call" && part.type !== "tool-result") {
        continue;
      }
      // A later turn can reuse a call ID. Its exchange starts at its own call.
      let exchange = latest.get(part.toolCallId);
      if (part.type === "tool-call" || !exchange) {
        exchange = [];
        latest.set(part.toolCallId, exchange);
      }
      exchange.push(part);
      if (invalidName(part)) {
        affected.add(exchange);
      }
    }
  }

  // Provider approval responses carry only an approval ID at this boundary.
  // Without a call ID we can safely pair and remove only application tool calls.
  const hasProviderApproval = prompt.some(
    (message) =>
      message.role === "tool" &&
      message.content.some((part) => part.type === "tool-approval-response")
  );
  const omitted = new Set(
    [...affected]
      .filter(
        (exchange) =>
          !hasProviderApproval ||
          exchange.some(
            (part) => part.type === "tool-call" && !part.providerExecuted
          )
      )
      .flat()
  );
  if (!omitted.size) {
    return prompt;
  }
  const messages: LanguageModelV3Prompt = [];
  for (const message of prompt) {
    if (
      (message.role !== "assistant" && message.role !== "tool") ||
      !message.content.some((part) => "toolCallId" in part && omitted.has(part))
    ) {
      messages.push(message);
      continue;
    }
    if (message.role === "assistant") {
      const content = message.content.flatMap<(typeof message.content)[number]>(
        (part) => {
          if (part.type === "tool-call" && omitted.has(part)) {
            return [
              {
                type: "text",
                text: "A previous tool exchange was omitted because its name could not be sent to this model.",
              },
            ];
          }
          return part.type === "tool-result" && omitted.has(part) ? [] : [part];
        }
      );
      if (content.length) {
        messages.push({ ...message, content });
      }
    } else {
      const content = message.content.filter(
        (part) => part.type !== "tool-result" || !omitted.has(part)
      );
      if (content.length) {
        messages.push({ ...message, content });
      }
    }
  }
  return messages;
}
