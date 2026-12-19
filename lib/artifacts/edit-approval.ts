import { z } from "zod";
import { singleDocumentRequested } from "./request-intent";

export function requiresEditApproval(text: string) {
  const normalized = text
    .normalize("NFKC")
    .replace(/[ـً-ٰٟ]/gu, "")
    .replace(/[أإآ]/gu, "ا");
  // "Yes" as document text is not a decision. A conditional reply must
  // go through the same server-claimed approval as any other edit request.
  if (
    /\b(?:after|until|if|once|when|unless|before)\s+i\s+(?:(?:say|reply|respond|answer|write|type)\s+(?:with\s+)?["'“‘«]?(?:yes|ok(?:ay)?|go ahead|agreed)\b|give\s+(?:you\s+)?(?:the|my)\s+go[ -]ahead\b)/iu.test(
      normalized
    ) ||
    /(?:^|[^\p{L}\p{N}_])و?(?:بعد|حتى|لما|عندما|اذا|لو|قبل|الا)\s+(?:(?:ان|ما)\s+)?(?:اقول|قلت|ارد|رديت|اكتب|كتبت)(?:\s*لك)?\s+(?:ب\s*)?["'“«]?(?:نعم|ايوه|ايوا|موافق|تمام|اوكي|حاضر)(?![\p{L}\p{N}_])/u.test(
      normalized
    )
  ) {
    return true;
  }
  // The first-person condition may follow dialect-specific wording, e.g.
  // «بعد ما أوافق» or «لمّا أوافق». It requests a card, never grants consent.
  return (
    /(?:^|[^\p{L}\p{N}_])[وف]?(?:لو|اذا)\s+وافقت(?![\p{L}\p{N}_])/u.test(
      normalized
    ) ||
    /(?:^|[^\p{L}\p{N}_])و?ب?(?:اوافق|موافقتي|اذني|تاكيدي)(?!\p{L})/u.test(
      normalized
    ) ||
    /(?:بعد|حتى|لحين|انتظر|اطلب|استاذن|قبل)\s+(?:ان\s+)?(?:الحصول\s+على\s+)?(?:موافقت|الموافق|اوافق|اذن|تعديل)|بموافقت|\b(?:approv(?:al|e)|permission|confirm(?:ation)?)\b/iu.test(
      normalized
    )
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
  const single = singleDocumentRequested(requestText);
  // The SDK may propose parallel edits. After the first claim a reload sees
  // the claimed part plus any still-pending sibling under a fresh CAS snapshot.
  // Count all edit states so a second card cannot authorize a second execution.
  if (
    single &&
    row.parts.filter(
      (value: unknown) =>
        value &&
        typeof value === "object" &&
        "type" in value &&
        value.type === "tool-updateDocument"
    ).length !== 1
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
      single &&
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
