import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { withCommanderScope } from "@/lib/agents/commander-scope";
import {
  taskRecordViewerPredicate,
  taskViewerPredicate,
} from "@/lib/agents/task-visibility";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/queries";
import { listPersonalIntegrationConnections } from "@/lib/integrations/personal-store";
import {
  type Category,
  categories,
  type Inbox,
  type InboxItem,
  mergeInbox,
} from "@/lib/notifications/inbox";

const headers = { "Cache-Control": "private, no-store" };
function eventId(...fields: string[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}
function iso(value: Date | string) {
  return new Date(value).toISOString();
}

async function tasks(org: string, userId: string): Promise<InboxItem[]> {
  const rows = (await db.execute(sql`
  SELECT id, title, status, COALESCE("reportedAt","createdAt") AS stamp
  FROM "AgentTask"
  WHERE "organizationId"=${org} AND status IN ('completed','failed')
    AND ${taskViewerPredicate(userId)}
  ORDER BY stamp DESC, id DESC LIMIT 40
 `)) as unknown as {
    id: string;
    title: string;
    status: "completed" | "failed";
    stamp: Date | string;
  }[];
  return rows.map((row) => ({
    id: eventId("task", row.id, row.status, iso(row.stamp)),
    category: "task",
    state: row.status,
    title: row.title,
    date: iso(row.stamp),
  }));
}
async function approvals(org: string, userId: string): Promise<InboxItem[]> {
  const rows = (await db.execute(sql`
  SELECT a.id,a."createdAt" AS stamp,t.title
  FROM "AgentApproval" a LEFT JOIN "AgentTask" t ON t.id=a."taskId" AND t."organizationId"=a."organizationId"
  WHERE a."organizationId"=${org} AND a.status='pending'
   AND (a."taskId" IS NULL OR t.id IS NOT NULL)
   AND ${taskRecordViewerPredicate(sql`a."taskId"`, userId)}
   AND (a."taskId" IS NULL OR NOT EXISTS (
    SELECT 1 FROM "AgentApproval" newer
    WHERE newer."organizationId"=a."organizationId" AND newer."taskId"=a."taskId"
    AND (newer."createdAt",newer.id)>(a."createdAt",a.id)
   ))
  ORDER BY a."createdAt" DESC,a.id DESC LIMIT 40
 `)) as unknown as { id: string; title: string | null; stamp: Date | string }[];
  return rows.map((row) => ({
    id: eventId("approval", row.id),
    category: "approval",
    state: "pending",
    title: row.title,
    date: iso(row.stamp),
  }));
}
async function integrations(org: string, userId: string): Promise<InboxItem[]> {
  const connections = await listPersonalIntegrationConnections({
    organizationId: org,
    userId,
  });
  return connections
    .filter(
      (c) =>
        c.status === "expired" || c.status === "error" || Boolean(c.lastError)
    )
    .slice(0, 40)
    .map((c) => ({
      id: eventId(
        "integration",
        c.providerId,
        c.connectionId,
        c.status,
        c.lastUsedAt?.toISOString() ?? ""
      ),
      category: "integration",
      state: c.status === "expired" ? "expired" : "error",
      title: c.providerId,
      date: null,
    }));
}

export async function GET() {
  const context = await getWorkspaceContext();
  if (!context || context.user.type !== "regular") {
    return Response.json({ error: "unauthorized" }, { status: 401, headers });
  }
  const {
    organizationId: org,
    user: { id: userId },
  } = context;
  // Separate read transactions keep a missing integration table from rolling back task and approval reads.
  const results = await Promise.allSettled([
    withCommanderScope(org, () => tasks(org, userId), userId),
    withCommanderScope(org, () => approvals(org, userId), userId),
    withCommanderScope(org, () => integrations(org, userId), userId),
  ]);
  const unavailable: Category[] = [];
  const rows = results.flatMap((result, i) => {
    if (result.status === "fulfilled") {
      return result.value;
    }
    unavailable.push(categories[i]);
    return [];
  });
  const inbox: Inbox = {
    organizationId: org,
    userId,
    items: mergeInbox(rows),
    unavailable,
  };
  return Response.json(inbox, {
    headers,
    status: unavailable.length === categories.length ? 503 : 200,
  });
}
