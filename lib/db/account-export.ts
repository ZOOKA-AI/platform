import "server-only";

import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  ACCOUNT_EXPORT_LIMITS,
  type AccountExportInput,
} from "@/lib/account/export";
import { db } from "@/lib/db/queries";
import {
  chat,
  document,
  message,
  organization,
  organizationMember,
  usageEvent,
  user,
} from "@/lib/db/schema";

// Reads only rows the user authored or belongs to. Every statement filters by
// the user's id (messages by the ids of the user's own chats), so another
// member's chats in a shared workspace are never read. One extra row past
// each limit is fetched so the export can say it was truncated.
export async function readAccountExportRows(
  userId: string
): Promise<AccountExportInput | null> {
  const [profile] = await db
    .select({
      id: user.id,
      email: user.email,
      emailVerifiedAt: user.emailVerifiedAt,
      createdAt: user.createdAt,
      signupSource: user.signupSource,
      signupMedium: user.signupMedium,
      signupCampaign: user.signupCampaign,
      signupReferrer: user.signupReferrer,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!profile) {
    return null;
  }

  const memberships = await db
    .select({
      organizationId: organizationMember.organizationId,
      organizationName: organization.name,
      role: organizationMember.role,
      createdAt: organizationMember.createdAt,
    })
    .from(organizationMember)
    .leftJoin(
      organization,
      eq(organization.id, organizationMember.organizationId)
    )
    .where(eq(organizationMember.userId, userId));

  const chats = await db
    .select({
      id: chat.id,
      title: chat.title,
      organizationId: chat.organizationId,
      visibility: chat.visibility,
      createdAt: chat.createdAt,
    })
    .from(chat)
    .where(eq(chat.userId, userId))
    .orderBy(desc(chat.createdAt))
    .limit(ACCOUNT_EXPORT_LIMITS.chats + 1);

  const chatIds = chats
    .slice(0, ACCOUNT_EXPORT_LIMITS.chats)
    .map((row) => row.id);
  const messages =
    chatIds.length === 0
      ? []
      : await db
          .select({
            id: message.id,
            chatId: message.chatId,
            role: message.role,
            parts: message.parts,
            attachments: message.attachments,
            createdAt: message.createdAt,
          })
          .from(message)
          .where(inArray(message.chatId, chatIds))
          .orderBy(asc(message.createdAt))
          .limit(ACCOUNT_EXPORT_LIMITS.messages + 1);

  const documents = await db
    .select({
      id: document.id,
      title: document.title,
      kind: document.kind,
      content: document.content,
      organizationId: document.organizationId,
      createdAt: document.createdAt,
    })
    .from(document)
    .where(eq(document.userId, userId))
    .orderBy(desc(document.createdAt))
    .limit(ACCOUNT_EXPORT_LIMITS.documents + 1);

  const usageEvents = await db
    .select({
      event: usageEvent.event,
      quantity: usageEvent.quantity,
      organizationId: usageEvent.organizationId,
      createdAt: usageEvent.createdAt,
    })
    .from(usageEvent)
    .where(eq(usageEvent.userId, userId))
    .orderBy(desc(usageEvent.createdAt))
    .limit(ACCOUNT_EXPORT_LIMITS.usageEvents + 1);

  let memories: AccountExportInput["memories"] = [];
  try {
    const rows = (await db.execute(sql`
      SELECT organization_id, memory_key, memory_value, importance, updated_at
      FROM agent_memory
      WHERE user_id = ${userId}
      ORDER BY updated_at DESC
      LIMIT ${ACCOUNT_EXPORT_LIMITS.memories + 1}
    `)) as unknown as {
      organization_id: string;
      memory_key: string;
      memory_value: string;
      importance: number;
      updated_at: unknown;
    }[];
    memories = rows.map((row) => ({
      organizationId: row.organization_id,
      key: row.memory_key,
      value: row.memory_value,
      importance: row.importance,
      updatedAt: row.updated_at,
    }));
  } catch {
    // agent_memory is optional in some environments; export the rest.
    memories = [];
  }

  return {
    user: profile,
    memberships,
    chats,
    messages,
    documents,
    usageEvents,
    memories,
  };
}
