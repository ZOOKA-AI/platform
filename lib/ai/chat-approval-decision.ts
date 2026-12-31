import { APPROVAL_TTL_MS } from "@/lib/ai/approval-history";

export interface ChatApprovalDecision {
  messageId: string;
  toolCallId: string;
  approvalId: string;
  approved: boolean;
}

interface ApprovalMessage {
  id: string;
  role: string;
  parts: unknown;
  createdAt?: Date;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

type ToolApprovalPart = Record<string, unknown> & {
  toolCallId: string;
  approval: Record<string, unknown> & { id: string };
};

function approvalPart(part: unknown): ToolApprovalPart | null {
  if (
    !record(part) ||
    typeof part.type !== "string" ||
    !(part.type.startsWith("tool-") || part.type === "dynamic-tool") ||
    typeof part.toolCallId !== "string" ||
    !record(part.approval) ||
    typeof part.approval.id !== "string"
  ) {
    return null;
  }
  return {
    ...part,
    toolCallId: part.toolCallId,
    approval: { ...part.approval, id: part.approval.id },
  };
}

export function approvalPointer(
  message: ApprovalMessage | undefined,
  approvalId: string,
  approved: boolean
): ChatApprovalDecision | undefined {
  if (message?.role !== "assistant" || !Array.isArray(message.parts)) {
    return;
  }
  for (const part of message.parts) {
    const tool = approvalPart(part);
    if (
      tool?.state === "approval-requested" &&
      tool.approval.id === approvalId
    ) {
      return {
        messageId: message.id,
        toolCallId: tool.toolCallId,
        approvalId,
        approved,
      };
    }
  }
}

/** Old open tabs can finish the latest button click without replaying their history. */
export function legacyApprovalPointer(
  message: ApprovalMessage | undefined
): ChatApprovalDecision | undefined {
  if (message?.role !== "assistant" || !Array.isArray(message.parts)) {
    return;
  }
  const decisions = message.parts.flatMap((part) => {
    const tool = approvalPart(part);
    if (
      tool?.state !== "approval-responded" ||
      typeof tool.approval.approved !== "boolean"
    ) {
      return [];
    }
    return [
      {
        messageId: message.id,
        toolCallId: tool.toolCallId,
        approvalId: tool.approval.id,
        approved: tool.approval.approved,
      },
    ];
  });
  return decisions.length === 1 ? decisions[0] : undefined;
}

function closedPart(
  part: NonNullable<ReturnType<typeof approvalPart>>,
  approved: boolean
) {
  const approval = { id: part.approval.id, approved };
  return approved
    ? {
        ...part,
        state: "output-error",
        approval,
        errorText:
          "تم تسجيل الموافقة. نتيجة التنفيذ غير متاحة. Approval recorded. Execution result unavailable.",
      }
    : { ...part, state: "output-denied", approval };
}

/** Build a provider-only copy. Unanswered history needs a terminal tool result
 * for the next model turn, but it is neither a human denial nor an approval. */
export function closeHistoricalApprovalParts(
  parts: readonly unknown[],
  resumeIndex?: number
): unknown[] {
  const history: unknown[] = [];
  let resumed: ToolApprovalPart | undefined;
  for (const [index, part] of parts.entries()) {
    const tool = approvalPart(part);
    if (tool?.state === "approval-responded" && index === resumeIndex) {
      resumed = tool;
    } else if (tool?.state === "approval-requested") {
      const { approval: _approval, ...call } = tool;
      history.push({
        ...call,
        state: "output-error",
        errorText:
          "No decision was applied to this proposal in this request. The tool was not run here.",
      });
    } else {
      history.push(
        tool?.state === "approval-responded"
          ? closedPart(tool, tool.approval.approved === true)
          : part
      );
    }
  }
  // The AI SDK resumes approvals only from the final tool message. A sibling
  // result or later text step must not strand the selected, authorized call.
  if (resumed) {
    history.push({ type: "step-start" }, resumed);
  }
  return history;
}

export function applyRecordedApproval(
  parts: unknown[],
  decision: ChatApprovalDecision
): unknown[] {
  return parts.map((part) => {
    const tool = approvalPart(part);
    return tool?.toolCallId === decision.toolCallId &&
      tool.approval.id === decision.approvalId &&
      (tool.state === "approval-requested" ||
        tool.state === "approval-responded")
      ? closedPart(tool, decision.approved)
      : part;
  });
}

export function planChatApproval(
  messages: readonly ApprovalMessage[],
  decision: ChatApprovalDecision,
  now: Date = new Date()
) {
  const row = messages.find((message) => message.id === decision.messageId);
  if (row?.role !== "assistant" || !Array.isArray(row.parts)) {
    return { state: "invalid" } as const;
  }
  const index = row.parts.findIndex((part) => {
    const tool = approvalPart(part);
    return (
      tool?.toolCallId === decision.toolCallId &&
      tool.approval.id === decision.approvalId
    );
  });
  const original = row.parts[index];
  const tool = approvalPart(original);
  if (!tool) {
    return { state: "invalid" } as const;
  }
  if (tool.state !== "approval-requested") {
    return tool.approval.approved === decision.approved
      ? ({ state: "recorded", parts: row.parts } as const)
      : ({ state: "invalid" } as const);
  }
  const age = now.getTime() - (row.createdAt?.getTime() ?? Number.NaN);
  if (
    messages.at(-1) !== row ||
    !Number.isFinite(age) ||
    age > APPROVAL_TTL_MS
  ) {
    return { state: "invalid" } as const;
  }
  return {
    state: "ready",
    index,
    original,
    stored: closedPart(tool, decision.approved),
    resume: {
      ...tool,
      state: "approval-responded",
      approval: { id: tool.approval.id, approved: decision.approved },
    },
  } as const;
}

export function finishedChatApprovalPart(
  parts: unknown[],
  original: unknown,
  fallback: unknown
) {
  const tool = approvalPart(original);
  const result = parts.find((part) => {
    const candidate = approvalPart(part);
    return (
      candidate?.toolCallId === tool?.toolCallId &&
      candidate?.preliminary !== true &&
      (candidate?.state === "output-available" ||
        candidate?.state === "output-error")
    );
  });
  return result ?? fallback;
}
