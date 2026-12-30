"use server";

import { cookies } from "next/headers";
import type { VisibilityType } from "@/components/visibility-selector";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  deleteMessagesByChatIdAfterTimestamp,
  getChatById,
  getMessageById,
  updateChatVisibilityById,
} from "@/lib/db/queries";
import { withRequestTenantAction } from "@/lib/db/request-tenant";

async function saveChatModelAsCookieImpl(model: string) {
  const cookieStore = await cookies();
  cookieStore.set("chat-model", model);
}

async function deleteTrailingMessagesImpl({ id }: { id: string }) {
  const context = await getWorkspaceContext();
  if (!context) {
    return;
  }

  const [message] = await getMessageById({
    id,
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  if (!message) {
    return;
  }

  await deleteMessagesByChatIdAfterTimestamp({
    chatId: message.chatId,
    timestamp: message.createdAt,
    organizationId: context.organizationId,
    userId: context.user.id,
  });
}

// Older conversations may be outside the refreshed first history page.
async function readChatVisibilityImpl(chatId: string) {
  const context = await getWorkspaceContext();
  if (!context) {
    return null;
  }
  const chat = await getChatById({
    id: chatId,
    organizationId: context.organizationId,
  });
  return chat && !chat.deletedAt && chat.userId === context.user.id
    ? chat.visibility
    : null;
}

async function updateChatVisibilityImpl({
  chatId,
  visibility,
}: {
  chatId: string;
  visibility: VisibilityType;
}) {
  const context = await getWorkspaceContext();
  if (!context || (visibility !== "private" && visibility !== "public")) {
    return null;
  }
  return updateChatVisibilityById({
    chatId,
    visibility,
    userId: context.user.id,
    organizationId: context.organizationId,
  });
}

// Tenant-scoped actions: each mutation runs inside the caller's tenant transaction.
export const saveChatModelAsCookie = withRequestTenantAction(
  saveChatModelAsCookieImpl
);
export const deleteTrailingMessages = withRequestTenantAction(
  deleteTrailingMessagesImpl
);
export const readChatVisibility = withRequestTenantAction(
  readChatVisibilityImpl
);
export const updateChatVisibility = withRequestTenantAction(
  updateChatVisibilityImpl
);
