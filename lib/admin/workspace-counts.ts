import "server-only";

import { sql } from "drizzle-orm";

import { limited } from "@/lib/admin/db-limit";
import { asFiniteNumber } from "@/lib/admin/format";
import { adminDb } from "@/lib/db/queries";

/**
 * The workspace section's fifteen counts in one round trip.
 *
 * They used to be fifteen separate queries fired at once. Through the pooler each one is a chance to
 * meet the parse/describe stall the pool watchdog retries after 6s (postgres.js#970), and on a page
 * that already issues forty reads the section was the loudest source of `db.watchdog` retries. One
 * statement cannot stall fifteen times, and the whole section answers in a single measured time.
 *
 * Column types are not uniform: `organizationId` is uuid on most tables and varchar on the agent
 * tables, so each predicate is written for its own column instead of casting the column to text
 * (which would throw the index away).
 */
export interface WorkspaceCounts {
  members: number;
  newMembersToday: number;
  chats: number;
  messages: number;
  agentMessages: number;
  agentTasks: number;
  agentTasksPending: number;
  executions: number;
  executionsFailed: number;
  approvalsPending: number;
  mediaJobs: number;
  mediaJobsFailed: number;
  browserSessions: number;
  mailMessages: number;
  usageEvents: number;
}

const TIMEOUT_MS = 8000;

export async function readWorkspaceCounts(
  organizationId: string,
  today: Date
): Promise<WorkspaceCounts> {
  const query = limited(() =>
    adminDb().execute(sql`
    select
      (select count(*) from "OrganizationMember" where "organizationId" = ${organizationId}::uuid)::int as "members",
      (select count(*) from "OrganizationMember" where "organizationId" = ${organizationId}::uuid and "createdAt" >= ${today})::int as "newMembersToday",
      (select count(*) from "Chat" where "organizationId" = ${organizationId}::uuid)::int as "chats",
      (select count(*) from "Message_v2" m join "Chat" c on c."id" = m."chatId" where c."organizationId" = ${organizationId}::uuid)::int as "messages",
      (select count(*) from "AgentMessage" where "organizationId" = ${organizationId}::uuid)::int as "agentMessages",
      (select count(*) from "AgentTask" where "organizationId" = ${organizationId})::int as "agentTasks",
      (select count(*) from "AgentTask" where "organizationId" = ${organizationId} and "status" in ('pending','running','claimed'))::int as "agentTasksPending",
      (select count(*) from "AgentExecution" where "organizationId" = ${organizationId})::int as "executions",
      (select count(*) from "AgentExecution" where "organizationId" = ${organizationId} and "status" = 'failed')::int as "executionsFailed",
      (select count(*) from "AgentApproval" where "status" = 'pending')::int as "approvalsPending",
      (select count(*) from "MediaJob" where "organizationId" = ${organizationId}::uuid)::int as "mediaJobs",
      (select count(*) from "MediaJob" where "organizationId" = ${organizationId}::uuid and "status" = 'failed')::int as "mediaJobsFailed",
      (select count(*) from "BrowserSession" where "organizationId" = ${organizationId})::int as "browserSessions",
      (select count(*) from "MailMessage" where "organizationId" = ${organizationId}::uuid)::int as "mailMessages",
      (select count(*) from "UsageEvent" where "organizationId" = ${organizationId}::uuid)::int as "usageEvents"
  `)
  );

  const row = await withTimeout(query, "workspace counts");
  const first = (row as unknown as Record<string, unknown>[])[0] ?? {};

  // Every field goes through the same guard as the screen: a driver that returns a string, or a
  // column that arrives null, becomes 0 here rather than NaN three layers up.
  const at = (key: keyof WorkspaceCounts): number =>
    asFiniteNumber(first[key]) ?? 0;

  return {
    members: at("members"),
    newMembersToday: at("newMembersToday"),
    chats: at("chats"),
    messages: at("messages"),
    agentMessages: at("agentMessages"),
    agentTasks: at("agentTasks"),
    agentTasksPending: at("agentTasksPending"),
    executions: at("executions"),
    executionsFailed: at("executionsFailed"),
    approvalsPending: at("approvalsPending"),
    mediaJobs: at("mediaJobs"),
    mediaJobsFailed: at("mediaJobsFailed"),
    browserSessions: at("browserSessions"),
    mailMessages: at("mailMessages"),
    usageEvents: at("usageEvents"),
  };
}

function withTimeout<T>(run: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${TIMEOUT_MS / 1000}s`)),
      TIMEOUT_MS
    );
    run.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
