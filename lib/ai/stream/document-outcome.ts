import type { UIMessageStreamWriter } from "ai";
import type { DocumentDecision } from "@/lib/artifacts/edit-approval";
import type { ChatMessage } from "@/lib/types";

type Chunk = Parameters<UIMessageStreamWriter<ChatMessage>["write"]>[0];
interface Options {
  lang: "ar" | "en";
  editRequested: boolean;
  readRequested: boolean;
  approvedEdit?: boolean;
  decision?: Pick<DocumentDecision, "approved" | "documentId" | "toolCallId">;
}

const documents = new Set(["createDocument", "updateDocument", "readDocument"]);
function idOf(value: unknown) {
  return value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    value.id.trim()
    ? value.id
    : undefined;
}

// Use only on the one-document path. The guard observes SDK tool receipts
// before redaction. It retains identifiers and flags, never document bodies.
export function createDocumentOutcome({
  lang,
  editRequested,
  readRequested,
  approvedEdit,
  decision,
}: Options) {
  const calls = new Map<string, { name: string; target?: string }>();
  const seen = new Set<string>();
  const editNeeded = editRequested || approvedEdit || Boolean(decision);
  let denied = decision?.approved === false;
  let pending = false;
  let failed = false;
  let created: string | undefined;
  let edited: string | undefined;
  let read = false;
  let finished = false;

  // The SDK emits just the result for an approved call from an earlier
  // response. Bind it to server-rebuilt history, never a model-supplied id.
  if (decision?.approved) {
    calls.set(decision.toolCallId, {
      name: "updateDocument",
      target: decision.documentId,
    });
    seen.add(decision.toolCallId);
  }

  function record(chunk: Extract<Chunk, { type: "tool-output-available" }>) {
    if (chunk.preliminary) {
      return;
    }
    const call = calls.get(chunk.toolCallId);
    if (!call) {
      return;
    }
    calls.delete(chunk.toolCallId);
    const output = chunk.output;
    const id = idOf(output);
    if (
      chunk.providerExecuted ||
      !id ||
      !output ||
      typeof output !== "object" ||
      "error" in output ||
      ("ok" in output && !output.ok) ||
      ("state" in output && output.state !== "SUCCESS")
    ) {
      failed = true;
      return;
    }
    if (call.name === "readDocument") {
      read =
        call.target === id &&
        id === (edited ?? created) &&
        "content" in output &&
        typeof output.content === "string" &&
        output.content.length > 0 &&
        "truncated" in output &&
        output.truncated === false;
      if (!read) {
        failed = true;
      }
      return;
    }
    if (!("persisted" in output) || output.persisted !== true) {
      failed = true;
      return;
    }
    read = false;
    if (call.name === "createDocument") {
      if (decision || edited || (created && created !== id)) {
        failed = true;
        return;
      }
      created = id;
    } else if (
      call.target === id &&
      id ===
        (decision?.documentId ?? created ?? (approvedEdit ? id : undefined))
    ) {
      edited = id;
    } else {
      failed = true;
    }
  }

  function filter(chunk: Chunk): Chunk | undefined {
    if (
      chunk.type === "text-start" ||
      chunk.type === "text-delta" ||
      chunk.type === "text-end"
    ) {
      return;
    }
    if (finished) {
      return chunk;
    }
    switch (chunk.type) {
      case "tool-input-available":
        if (seen.has(chunk.toolCallId)) {
          failed = true;
          break;
        }
        seen.add(chunk.toolCallId);
        if (documents.has(chunk.toolName)) {
          if (chunk.providerExecuted) {
            failed = true;
            break;
          }
          calls.set(chunk.toolCallId, {
            name: chunk.toolName,
            target: idOf(chunk.input),
          });
        }
        break;
      case "tool-output-available":
        record(chunk);
        break;
      case "tool-approval-request":
        pending = true;
        break;
      case "tool-output-denied":
        denied = true;
        break;
      case "tool-input-error":
      case "tool-output-error":
      case "error":
      case "abort":
      case "data-document-error":
        failed = true;
        break;
      default:
        break;
    }
    return chunk;
  }

  function isComplete() {
    return (
      !failed &&
      !pending &&
      !denied &&
      calls.size === 0 &&
      Boolean(editNeeded ? edited : created) &&
      (!readRequested || read)
    );
  }
  function text() {
    const ar = lang === "ar";
    if (denied) {
      return ar ? "لم تتم الموافقة على التعديل." : "The edit was not approved.";
    }
    if (pending) {
      if (created && !edited && !failed) {
        return ar
          ? "حُفظت المسودة. التعديل بانتظار موافقتك."
          : "The draft was saved. The edit is waiting for your approval.";
      }
      return ar ? "الطلب بانتظار الموافقة." : "Approval is pending.";
    }
    if (isComplete()) {
      if (edited) {
        return ar
          ? "حُفظ التعديل في المستند نفسه وتحققت من النسخة الأخيرة."
          : "The edit was saved to the same document and its latest version was verified.";
      }
      return ar
        ? "حُفظ المستند في زوكا وتحققت من النسخة المحفوظة."
        : "The document was saved in Zooka and the saved version was verified.";
    }
    if (created && editNeeded && !edited) {
      return ar
        ? "حُفظت المسودة، ولم أتأكد من حفظ التعديل."
        : "The draft was saved. I could not verify the edit.";
    }
    if ((edited || created) && readRequested && !read) {
      return ar
        ? "تأكد الحفظ، لكن لم أتأكد من قراءة النسخة الأخيرة كاملة."
        : "The save was verified. I could not verify a full read of the latest version.";
    }
    if (approvedEdit || decision) {
      return ar ? "لم أتأكد من حفظ التعديل." : "I could not verify the edit.";
    }
    return ar
      ? "لم أتأكد من حفظ المستند في زوكا."
      : "I could not verify that the document was saved in Zooka.";
  }
  function finish(): Chunk[] {
    if (finished) {
      return [];
    }
    finished = true;
    // The live approval card already shows the pending state. Persisting it
    // as prose would leave a stale prompt beside the final confirmed edit.
    if (pending && !denied) {
      return [];
    }
    const id = "document-outcome";
    return [
      { type: "text-start", id },
      { type: "text-delta", id, delta: text() },
      { type: "text-end", id },
    ];
  }
  return { filter, finish, text, isComplete };
}
