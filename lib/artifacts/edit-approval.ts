import { z } from "zod";
import { singleDocumentRequested } from "./request-intent";

export function requiresEditApproval(text: string) {
  return /(?:بعد|حتى|لحين|انتظر|اطلب|استاذن|قبل)\s+(?:ان\s+)?(?:الحصول\s+على\s+)?(?:موافقت|الموافق|اوافق|اذن|تعديل)|بموافقت|\b(?:approv(?:al|e)|permission|confirm(?:ation)?)\b/iu.test(
    text.normalize("NFKC").replace(/[ـً-ٰٟ]/gu, "").replace(/[أإآ]/gu, "ا")
  );
}

const edit = z.object({
  type: z.literal("tool-updateDocument"),
  state: z.literal("approval-responded"),
  toolCallId: z.string().min(1),
  approval: z.object({ id: z.string().min(1), approved: z.boolean() }),
  input: z.object({ id: z.string().uuid(), description: z.string().min(1) }),
});
const creation = z.object({
  type: z.literal("tool-createDocument"),
  state: z.literal("output-available"),
  output: z.object({ id: z.string().uuid(), persisted: z.literal(true) }),
});
const pending = z.object({
  type: z.literal("tool-updateDocument"),
  state: z.literal("approval-requested"),
  toolCallId: z.string(),
  approval: z.object({ id: z.string() }),
});
interface Message {
  id: string;
  role: string;
  parts: unknown;
}

/** Only use the result of rebuildApprovalHistory and the matching stored rows.
 * No model or client field can supply the id or text of an approved edit. */
export function documentDecision(
  rebuilt: readonly Message[],
  stored: readonly Message[],
  requestText: string
) {
  const last = rebuilt.at(-1);
  const row = stored.at(-1);
  if (
    !last ||
    !row ||
    last.role !== "assistant" ||
    row.role !== "assistant" ||
    last.id !== row.id ||
    !Array.isArray(last.parts) ||
    !Array.isArray(row.parts)
  ) {
    return;
  }
  for (const [index, part] of last.parts.entries()) {
    const decision = edit.safeParse(part);
    const before = pending.safeParse(row.parts[index]);
    if (!decision.success || !before.success) {
      continue;
    }
    const { toolCallId, input, approval } = decision.data;
    if (
      before.data.toolCallId !== toolCallId ||
      before.data.approval.id !== approval.id
    ) {
      continue;
    }
    if (
      singleDocumentRequested(requestText) &&
      !row.parts.slice(0, index).some((value: unknown) => {
        const created = creation.safeParse(value);
        return created.success && created.data.output.id === input.id;
      })
    ) {
      return;
    }
    // Atomic claim leaves a non-executable state on an interrupted response.
    // Successful completion replaces it with the actual execution receipt.
    const claimed = structuredClone(row.parts);
    claimed[index] = {
      ...claimed[index],
      approval,
      state: approval.approved ? "output-error" : "output-denied",
      ...(approval.approved ? { errorText: "document_edit_unverified" } : {}),
    };
    return {
      messageId: row.id,
      expected: row.parts,
      claimed,
      approved: approval.approved,
      documentId: input.id,
      toolCallId,
      description: input.description,
    };
  }
}

export type DocumentDecision = NonNullable<ReturnType<typeof documentDecision>>;
