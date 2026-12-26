import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import { isUuid, type TenantContext } from "@/lib/db/tenant";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

// MCP proves the workspace before dispatch. Local tools need the app connection
// that can write the ledger and the target table. Never move ledger access to
// the runtime role or execute tools on the authentication service connection.
export async function withMcpWorkspace<T>(
  context: TenantContext,
  work: () => Promise<T>,
  options?: { requireAdmin: boolean }
): Promise<T> {
  const { organizationId, userId } = context;
  if (
    commanderActiveDb() ||
    !isUuid(organizationId) ||
    (userId !== null && !isUuid(userId))
  ) {
    throw new Error("invalid_mcp_scope");
  }
  return await db.transaction(async (tx) => {
    const subject = userId ?? "";
    await tx.execute(sql`
      SELECT set_config('app.organization_id', ${organizationId}, true),
             set_config('app.user_id', ${subject}, true),
             set_config('request.jwt.claim.sub', ${subject}, true),
             set_config('request.jwt.claims', ${userId ? JSON.stringify({ sub: userId, role: "authenticated" }) : "{}"}, true)
    `);
    const [scope] = await tx.execute<{ allowed: boolean }>(sql`
      SELECT NOT rolsuper AND NOT rolbypassrls
        AND current_setting('app.organization_id', true) = ${organizationId}
        AND current_setting('app.user_id', true) = ${subject}
        AS allowed FROM pg_roles WHERE rolname = current_user
    `);
    if (!scope?.allowed) {
      throw new Error("invalid_mcp_role");
    }
    if (options?.requireAdmin && !userId) {
      throw new Error("mcp_admin_required");
    }
    if (userId) {
      const [member] = await tx.execute<{ present: boolean }>(sql`
        SELECT EXISTS (SELECT 1 FROM "OrganizationMember"
          WHERE "organizationId" = ${organizationId} AND "userId" = ${userId}
            AND (${!options?.requireAdmin}::boolean OR role IN ('owner', 'admin'))) AS present
      `);
      if (!member?.present) {
        throw new Error("mcp_membership_required");
      }
    }
    const result = await runWithCommanderDb(tx, work);
    // Some optional UI readers swallow query errors. An aborted transaction
    // must never produce a successful tool result.
    await tx.execute(sql`SELECT 1`);
    return result;
  });
}
