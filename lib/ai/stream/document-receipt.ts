import type { UIMessageStreamWriter } from "ai";
import type { ChatMessage } from "@/lib/types";

type ChatChunk = Parameters<UIMessageStreamWriter<ChatMessage>["write"]>[0];

/**
 * The SDK already gave the model the read-back text for this step. Avoid
 * copying the private body into the tool card, which is also chat history.
 * An output chunk carries only its call id, so track the paired input.
 */
export function documentReceiptFilter() {
  const reads = new Set<string>();
  return (chunk: ChatChunk): ChatChunk => {
    if (
      (chunk.type === "tool-input-start" ||
        chunk.type === "tool-input-available") &&
      chunk.toolName === "readDocument"
    ) {
      reads.add(chunk.toolCallId);
    }
    if (
      chunk.type !== "tool-output-available" ||
      !reads.has(chunk.toolCallId) ||
      !chunk.output ||
      typeof chunk.output !== "object" ||
      !("content" in chunk.output)
    ) {
      return chunk;
    }
    const { content: _body, ...receipt } = chunk.output;
    return { ...chunk, output: receipt };
  };
}
