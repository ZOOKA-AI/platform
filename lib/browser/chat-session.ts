import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import { browserEvent, browserSession, chat } from "@/lib/db/schema";
import { appendEvent, createSession } from "./sessions";

export interface BrowserChat {
  chatId: string;
  turnId?: string;
  newTurn: boolean;
}

// Called inside one authenticated tenant transaction. The chat row serializes
// first use across model tool calls, retries and parallel web processes.
export async function chatBrowserSession({
  organizationId,
  userId,
  context,
  navigate,
}: {
  organizationId: string;
  userId: string;
  context: BrowserChat;
  navigate: boolean;
}) {
  const [owned] = await db
    .select({ id: chat.id })
    .from(chat)
    .where(
      and(
        eq(chat.id, context.chatId),
        eq(chat.organizationId, organizationId),
        eq(chat.userId, userId),
        eq(chat.visibility, "private"),
        isNull(chat.deletedAt)
      )
    )
    .for("update");
  if (!owned) {
    throw new Error("private_chat_required");
  }

  const [previous] = await db
    .select({ session: browserSession, detail: browserEvent.detail })
    .from(browserSession)
    .innerJoin(
      browserEvent,
      and(
        eq(browserEvent.sessionId, browserSession.id),
        eq(browserEvent.organizationId, organizationId),
        eq(browserEvent.kind, "chat_bound"),
        sql`${browserEvent.detail}->>'chatId' = ${owned.id}`
      )
    )
    .where(
      and(
        eq(browserSession.organizationId, organizationId),
        eq(browserSession.ownerId, userId)
      )
    )
    .orderBy(desc(browserSession.createdAt))
    .limit(1);

  const canStart = navigate && context.newTurn && Boolean(context.turnId);
  if (previous) {
    const ended =
      ["stopped", "expired", "failed"].includes(previous.session.status) ||
      new Date(previous.session.expiresAt).getTime() <= Date.now();
    const bound = previous.detail as { turnId?: string };
    if (!ended || !canStart || bound.turnId === context.turnId) {
      return { session: previous.session, start: false };
    }
  } else if (!canStart) {
    return null;
  }

  const session = await createSession({
    organizationId,
    ownerId: userId,
    ttlMinutes: 30,
  });
  await appendEvent({
    organizationId,
    sessionId: session.id,
    kind: "chat_bound",
    actor: "system",
    detail: { chatId: owned.id, turnId: context.turnId },
  });
  return { session, start: true };
}
