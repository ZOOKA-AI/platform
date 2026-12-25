import type { ChatApprovalDecision } from "@/lib/ai/chat-approval-decision";

type ApprovalDeliveryResult =
  | { state: "recorded"; decision: ChatApprovalDecision }
  | { state: "unconfirmed"; errorReported: boolean }
  | { state: "busy" };

/** Transport completion alone does not mean the server recorded an approval. */
export function createChatApprovalDelivery(chatId: string) {
  const recorded = new Map<string, ChatApprovalDecision>();
  let active: {
    decision: ChatApprovalDecision;
    errorReported: boolean;
  } | null = null;
  const approvalKey = (decision: ChatApprovalDecision) =>
    JSON.stringify([
      chatId,
      decision.messageId,
      decision.toolCallId,
      decision.approvalId,
    ]);

  return {
    acknowledge(receipt: ChatApprovalDecision) {
      const key = approvalKey(receipt);
      if (
        active &&
        approvalKey(active.decision) === key &&
        active.decision.approved === receipt.approved
      ) {
        recorded.set(key, receipt);
      }
    },
    reportTransportError() {
      if (active) {
        active.errorReported = true;
      }
    },
    async submit(
      decision: ChatApprovalDecision,
      send: () => Promise<void>
    ): Promise<ApprovalDeliveryResult> {
      if (active) {
        return { state: "busy" };
      }
      const key = approvalKey(decision);
      const previous = recorded.get(key);
      if (previous) {
        return { state: "recorded", decision: previous };
      }
      const attempt = { decision, errorReported: false };
      active = attempt;
      try {
        await send();
      } catch {
        // A dropped response and a rejected request are both unconfirmed until
        // a matching committed receipt arrives. Never replay a POST here.
      } finally {
        active = null;
      }
      const receipt = recorded.get(key);
      return receipt
        ? { state: "recorded", decision: receipt }
        : { state: "unconfirmed", errorReported: attempt.errorReported };
    },
  };
}
