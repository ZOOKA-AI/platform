import {
  type ChatFailureCode,
  classifyChatFailure,
} from "@/lib/saas/chat-failure-codes";

export type { ChatFailureCode } from "@/lib/saas/chat-failure-codes";
export {
  classifyChatFailure,
  sanitizeFailureMessage,
} from "@/lib/saas/chat-failure-codes";

/**
 * Persist one failed turn with its cause. Best effort: a logging failure must never replace the
 * user's error message with a different one.
 */
export async function recordChatFailure(input: {
  chatId: string | null;
  userId: string | null;
  workspaceId: string | null;
  model: string | null;
  error: unknown;
}): Promise<{ code: ChatFailureCode }> {
  const { code, message } = classifyChatFailure(input.error);
  // Imported here, not at module scope: the audit writer pulls the auth stack, and a static
  // import of it would drag next-auth into every test that loads the chat route.
  const { recordPlatformAudit } = await import("@/lib/auth/platform-role");
  await recordPlatformAudit({
    actorUserId: input.userId,
    action: "chat.failed",
    target: input.chatId,
    outcome: "error",
    metadata: {
      errorCode: code,
      message,
      model: input.model,
      workspaceId: input.workspaceId,
      recordedAt: new Date().toISOString(),
    },
  });
  return { code };
}
