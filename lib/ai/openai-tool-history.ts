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

/**
 * Reasoning from earlier turns is not replayed to OpenAI models.
 *
 * An OpenAI reasoning part carries an item id and encrypted content that only the provider which
 * produced it can verify. The AI Gateway may serve the next turn from another provider for the
 * same model (production, 2026-12-12: an `rs_…` item written by one provider was sent to Azure,
 * which answered HTTP 400 "The encrypted content for item rs_… could not be verified"), and the
 * whole turn failed. Earlier turns' reasoning is not needed to answer the new message. Reasoning
 * inside the current turn (after the last user message, e.g. around tool calls) is kept as is.
 */
export function dropPriorTurnReasoning(
  prompt: LanguageModelV3Prompt
): LanguageModelV3Prompt {
  let lastUser = -1;
  for (let i = prompt.length - 1; i >= 0; i--) {
    if (prompt[i].role === "user") {
      lastUser = i;
      break;
    }
  }
  if (lastUser <= 0) {
    return prompt;
  }
  let changed = false;
  const next: LanguageModelV3Prompt = [];
  prompt.forEach((message, index) => {
    if (
      index >= lastUser ||
      (message.role !== "assistant" && message.role !== "tool")
    ) {
      next.push(message);
      return;
    }
    // Earlier turns: no reasoning, and no OpenAI item ids on what remains. An id (msg_…, fc_…)
    // refers to an item stored by the provider that wrote it; sent to another provider it fails
    // the same way, or as "provided without its required reasoning item".
    const content = (
      message.content as Array<{
        type: string;
        providerOptions?: Record<string, unknown>;
      }>
    )
      .filter((part) => part.type !== "reasoning")
      .map((part) => {
        const openai = part.providerOptions?.openai as
          | Record<string, unknown>
          | undefined;
        if (!openai || !("itemId" in openai)) {
          return part;
        }
        const { itemId: _itemId, ...rest } = openai;
        return {
          ...part,
          providerOptions: { ...part.providerOptions, openai: rest },
        };
      });
    const same =
      content.length === message.content.length &&
      content.every((part, i) => part === message.content[i]);
    if (same) {
      next.push(message);
      return;
    }
    changed = true;
    // A turn that held only reasoning is left out rather than sent as an empty message.
    if (content.length > 0) {
      next.push({ ...message, content } as typeof message);
    }
  });
  return changed ? next : prompt;
}

/** For a fallback model: no reasoning from the requested model is replayed, current turn included. */
export function dropAllReasoning(
  prompt: LanguageModelV3Prompt
): LanguageModelV3Prompt {
  return dropPriorTurnReasoning([
    ...prompt,
    { role: "user", content: [] },
  ]).slice(0, -1);
}
