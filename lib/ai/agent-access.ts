import equal from "fast-deep-equal";

const googleDriveToolNames = new Set([
  "tool-searchGoogleDrive",
  "tool-readGoogleDriveFile",
]);

// Approved calls to these tools must match a server-persisted approval
// request, so a client cannot forge an approved call with its own input.
const verifiedApprovalToolNames = new Set([
  ...googleDriveToolNames,
  "tool-createGitHubIssue",
  "tool-commentOnGitHubIssue",
  "tool-commitGitHubFile",
  "tool-createGitHubPullRequest",
  "tool-postToX",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function hasApprovedGoogleDriveCall(
  messages: readonly unknown[] | undefined
) {
  return (
    messages?.some(
      (message) =>
        isRecord(message) &&
        Array.isArray(message.parts) &&
        message.parts.some(
          (part) =>
            isRecord(part) &&
            typeof part.type === "string" &&
            googleDriveToolNames.has(part.type) &&
            part.state === "approval-responded" &&
            isRecord(part.approval) &&
            part.approval.approved === true
        )
    ) ?? false
  );
}

export function hasUnverifiedApprovedGoogleDriveCall(
  messages: readonly unknown[] | undefined,
  persistedMessages: readonly {
    id: string;
    parts: unknown;
    role: string;
  }[]
) {
  return (
    messages?.some(
      (message) =>
        isRecord(message) &&
        typeof message.id === "string" &&
        message.role === "assistant" &&
        Array.isArray(message.parts) &&
        message.parts.some((part) => {
          if (
            !isRecord(part) ||
            typeof part.type !== "string" ||
            !verifiedApprovalToolNames.has(part.type) ||
            part.state !== "approval-responded" ||
            !isRecord(part.approval) ||
            part.approval.approved !== true ||
            typeof part.approval.id !== "string" ||
            typeof part.toolCallId !== "string"
          ) {
            return false;
          }

          const clientApproval = part.approval;
          return !persistedMessages.some(
            (persistedMessage) =>
              persistedMessage.id === message.id &&
              persistedMessage.role === "assistant" &&
              Array.isArray(persistedMessage.parts) &&
              persistedMessage.parts.some((persistedPart) => {
                const persistedApproval = isRecord(persistedPart)
                  ? persistedPart.approval
                  : undefined;
                return (
                  isRecord(persistedPart) &&
                  persistedPart.type === part.type &&
                  persistedPart.state === "approval-requested" &&
                  persistedPart.toolCallId === part.toolCallId &&
                  equal(persistedPart.input, part.input) &&
                  isRecord(persistedApproval) &&
                  persistedApproval.id === clientApproval.id
                );
              })
          );
        })
    ) ?? false
  );
}

function approvalKey(part: unknown) {
  if (
    isRecord(part) &&
    typeof part.type === "string" &&
    part.type.startsWith("tool-") &&
    typeof part.toolCallId === "string" &&
    isRecord(part.approval) &&
    typeof part.approval.id === "string"
  ) {
    return JSON.stringify([part.type, part.toolCallId, part.approval.id]);
  }
}

export function hasPendingToolApproval(
  messages: readonly unknown[],
  existingMessageIds: ReadonlySet<string> = new Set(),
  priorLast?: { id: string; role: string; parts: readonly unknown[] }
) {
  // The SDK can append another approval to the same assistant message.
  // Compare against its server-rebuilt parts, keeping older requests out.
  const continued = priorLast?.role === "assistant" ? priorLast : undefined;
  const previous = new Set(continued?.parts.map(approvalKey));
  return messages.some((message) => {
    if (
      !isRecord(message) ||
      typeof message.id !== "string" ||
      !Array.isArray(message.parts)
    ) {
      return false;
    }
    const fresh = !existingMessageIds.has(message.id);
    const sameAssistant =
      message.role === "assistant" && message.id === continued?.id;
    return message.parts.some((part) => {
      if (!isRecord(part) || part.state !== "approval-requested") {
        return false;
      }
      if (fresh) {
        return true;
      }
      const key = approvalKey(part);
      return sameAssistant && key !== undefined && !previous.has(key);
    });
  });
}

export function isAgentAccessAuthorized({
  agentMode,
  supportsTools,
  monthlyAgentRuns,
  agentRunsUsed,
  quotaAllowed,
}: {
  agentMode: boolean;
  supportsTools: boolean;
  monthlyAgentRuns: number;
  agentRunsUsed: number;
  quotaAllowed: boolean;
}) {
  return (
    agentMode &&
    supportsTools &&
    monthlyAgentRuns > 0 &&
    agentRunsUsed < monthlyAgentRuns &&
    quotaAllowed
  );
}
