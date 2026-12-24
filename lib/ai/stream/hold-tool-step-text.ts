/**
 * Keeps a model's working notes out of the chat.
 *
 * Production 2026-11-29 (owner chat, gemini-2.5-flash-lite in Agent mode): before calling a tool the
 * model wrote its plan as ordinary reply text ("There was an error in the previous turn. The user
 * wants ... I need to call searchGoogleDrive ..."), and it was shown to the user. That text is not a
 * reasoning channel (those are never sent for tool models), so hiding a reasoning part would not stop
 * it, and hiding it with CSS would still ship it to the browser.
 *
 * Rule, applied on the server before anything is streamed: text written in a step that ends in a tool
 * call is held and dropped; text in a step without a tool call (the answer) is released when the step
 * finishes. The user sees tool cards (name, status, result) and the final answer only.
 */

interface Chunk {
  type: string;
}

const TEXT_TYPES = new Set(["text-start", "text-delta", "text-end"]);
const TOOL_TYPES = new Set(["tool-input-start", "tool-call"]);
const RELEASE_TYPES = new Set(["finish-step", "finish", "error", "abort"]);

export function holdToolStepText<T extends Chunk>(): TransformStream<T, T> {
  let held: T[] = [];
  let stepHasTool = false;

  const release = (controller: TransformStreamDefaultController<T>) => {
    if (!stepHasTool) {
      for (const chunk of held) {
        controller.enqueue(chunk);
      }
    }
    held = [];
  };

  return new TransformStream<T, T>({
    transform(chunk, controller) {
      if (chunk.type === "start-step") {
        held = [];
        stepHasTool = false;
        controller.enqueue(chunk);
        return;
      }
      if (TEXT_TYPES.has(chunk.type)) {
        if (stepHasTool) {
          return; // text after a tool call in the same step is working notes too
        }
        held.push(chunk);
        return;
      }
      if (TOOL_TYPES.has(chunk.type)) {
        stepHasTool = true;
        held = [];
        controller.enqueue(chunk);
        return;
      }
      if (RELEASE_TYPES.has(chunk.type)) {
        release(controller);
        if (chunk.type === "finish-step" || chunk.type === "start-step") {
          stepHasTool = false;
        }
        controller.enqueue(chunk);
        return;
      }
      controller.enqueue(chunk);
    },
    flush(controller) {
      release(controller);
    },
  });
}
