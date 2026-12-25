import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";

export interface KnowledgeOwner {
  organizationId: string;
  userId: string;
}

// biome-ignore lint/style/useConsistentTypeDefinitions: Drizzle SQL results must satisfy its Record constraint.
type Upload = {
  id: string;
  title: string;
  contentType: string;
  content: string;
};
export const knowledgeUploadUrl = (id: string) =>
  `/api/workspace/knowledge/${id}`;

// Explicit ownership also protects calls made before tenant-RLS rollout.
function belongsTo(owner: KnowledgeOwner) {
  return sql`"organizationId" = ${owner.organizationId}::uuid AND "userId" = ${owner.userId}::uuid`;
}

function isMember(owner: KnowledgeOwner) {
  return sql`EXISTS (SELECT 1 FROM "OrganizationMember" WHERE ${belongsTo(owner)})`;
}

export async function saveKnowledgeUpload(input: Upload & KnowledgeOwner) {
  const rows = await db.execute<{ id: string }>(sql`
    INSERT INTO "WorkspaceKnowledgeUpload" (id, "organizationId", "userId", title, "contentType", content)
    SELECT ${input.id}::uuid, ${input.organizationId}::uuid, ${input.userId}::uuid,
           ${input.title}, ${input.contentType}, ${input.content} WHERE ${isMember(input)}
    RETURNING id`);
  if (!rows.length) {
    throw new Error("knowledge_upload_unavailable");
  }
}

export async function listKnowledgeUploads(
  owner: KnowledgeOwner,
  before: string | null
) {
  const older = before
    ? sql`AND ("createdAt", id) < (SELECT "createdAt", id FROM "WorkspaceKnowledgeUpload" WHERE id = ${before}::uuid AND ${belongsTo(owner)})`
    : sql``;
  const rows = Array.from(
    await db.execute<Omit<Upload, "content">>(sql`
    SELECT id, title, "contentType" FROM "WorkspaceKnowledgeUpload"
    WHERE ${belongsTo(owner)} AND ${isMember(owner)} ${older} ORDER BY "createdAt" DESC, id DESC
    LIMIT 101`)
  );
  return {
    uploads: rows.slice(0, 100),
    nextCursor: rows.length > 100 ? rows[99].id : null,
  };
}

export async function readKnowledgeUpload(owner: KnowledgeOwner, id: string) {
  const [upload] = await db.execute<Upload>(sql`
    SELECT id, title, "contentType", content FROM "WorkspaceKnowledgeUpload"
    WHERE id = ${id}::uuid AND ${belongsTo(owner)} AND ${isMember(owner)}`);
  return upload;
}

export async function editKnowledgeUpload(
  owner: KnowledgeOwner,
  id: string,
  content: string
) {
  const result =
    await db.execute(sql`UPDATE "WorkspaceKnowledgeUpload" SET content = ${content}
    WHERE id = ${id}::uuid AND ${belongsTo(owner)} AND ${isMember(owner)} RETURNING id`);
  return result.length > 0;
}

export async function deleteKnowledgeUpload(owner: KnowledgeOwner, id: string) {
  const result = await db.execute(sql`DELETE FROM "WorkspaceKnowledgeUpload"
    WHERE id = ${id}::uuid AND ${belongsTo(owner)} AND ${isMember(owner)} RETURNING id`);
  return result.length > 0;
}
