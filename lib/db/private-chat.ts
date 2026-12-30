import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";

const publicTools = new Set([
  "getWeather",
  "searchWeb",
  "readUrl",
  "listConnectorMatrix",
  "showTaskProgress",
]);
export function isPublicChatTool(name: string) {
  return publicTools.has(name);
}

export function containsPrivateFile(part: {
  type: string;
  text?: unknown;
  url?: unknown;
}) {
  if (["file", "image", "source-document"].includes(part.type)) {
    return true;
  }
  return [part.text, part.url].some(
    (value) =>
      typeof value === "string" &&
      /\/api\/(?:files\/|document\?|workspace\/(?:knowledge|documents)\/)/i.test(
        value
      )
  );
}

// UPDATE, rather than a read followed by a write, serializes this admission
// with visibility changes. The marker outlives edited/deleted tool messages.
export async function lockChatForPrivateSources(
  chatId: string,
  organizationId: string,
  userId: string
) {
  const rows = await db.execute(sql`UPDATE "Chat" SET "privateSources" = true
    WHERE id = ${chatId}::uuid AND "organizationId" = ${organizationId}::uuid
      AND "userId" = ${userId}::uuid AND "deletedAt" IS NULL AND visibility = 'private' RETURNING id`);
  return rows.length > 0;
}
