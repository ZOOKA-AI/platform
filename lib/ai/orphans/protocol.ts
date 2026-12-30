import { z } from "zod";
import { ORPHANS_TOOLS } from "@/lib/ai/orphans-planner";
import { verifiedSourceInput } from "@/lib/ai/tools/verified-sources";
import { sourceOutcome } from "@/lib/orphans/source-outcome";

export const scopedToolName = z.enum(ORPHANS_TOOLS);
const envelope = {
  sessionId: z.uuid(),
  routePath: z.literal("/orphansservice").optional(),
};
export const orphansRequest = z.discriminatedUnion("action", [
  z.strictObject({
    ...envelope,
    action: z.literal("message"),
    text: z.string().trim().min(1).max(4000),
  }),
  z.strictObject({
    ...envelope,
    action: z.literal("source"),
    source: verifiedSourceInput,
  }),
  z.strictObject({
    ...envelope,
    action: z.literal("tool"),
    tool: scopedToolName,
    input: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    ...envelope,
    action: z.literal("decision"),
    approvalId: z.uuid(),
    approved: z.boolean(),
  }),
  z.strictObject({ ...envelope, action: z.literal("history") }),
]);

export type EventRecord = Record<string, unknown>;
export function publicHistory(events: EventRecord[]) {
  const decided = new Set(
    events.filter((e) => e.type === "decided").map((e) => e.approvalId)
  );
  const settled = new Set(
    events
      .filter(
        (e) =>
          ["text", "result", "error"].includes(String(e.type)) && e.approvalId
      )
      .map((e) => e.approvalId)
  );
  const visible: EventRecord[] = [];
  for (const e of events) {
    if (e.type === "source_outcome") {
      const parsed = sourceOutcome.safeParse(e);
      if (parsed.success) {
        visible.push(parsed.data);
      }
      continue;
    }
    if (
      ["source", "result", "text", "user"].includes(String(e.type)) ||
      (e.type === "approval" && !decided.has(e.approvalId))
    ) {
      visible.push(e);
    } else if (
      e.type === "execution_unconfirmed" &&
      !settled.has(e.approvalId)
    ) {
      visible.push({
        type: "text",
        approvalId: e.approvalId,
        text: "اعتُمد الإجراء ولم تُثبت نتيجته بعد. راجع السجل قبل إعادة المحاولة.",
      });
    } else if (e.type === "decided" && e.approved === false) {
      visible.push({
        type: "text",
        approvalId: e.approvalId,
        text: "ألغيتَ طلب التنفيذ.",
      });
    } else if (e.type === "error" && e.approvalId) {
      visible.push({
        type: "text",
        approvalId: e.approvalId,
        text: "تعذر التحقق من تنفيذ الإجراء.",
      });
    }
  }
  return visible;
}

export async function readOrphansBody(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > 24_576) {
    return null;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      length += value.byteLength;
      if (length > 24_576) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks)
    );
  } finally {
    reader.releaseLock();
  }
}
