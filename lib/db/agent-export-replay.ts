import "server-only";

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "./queries";
import { runInTenantPhase } from "./tenant-client";

export const agentExportKeyPattern =
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface ExportIdentity {
  organizationId: string;
  userId: string;
  key: string;
  message: string;
  format: "pdf" | "docx" | "xlsx";
}

const responseHeaders = {
  "cache-control": "no-store",
  "content-type": "application/json",
};

/**
 * A committed claim prevents duplicate external work while the request is in flight.
 * The only production callback is executeAgent, whose successful response is a
 * nonempty JSON object. An empty body therefore denotes a pending claim, never a
 * successful response. Interrupted claims stay pending until explicitly reconciled:
 * expiring them automatically could repeat an already-billed provider request.
 */
export async function withAgentExportReplay(
  input: ExportIdentity,
  work: (markExternalWorkStarted: () => void) => Promise<Response>
) {
  const key = input.key.toLowerCase();
  const { organizationId, userId } = input;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([input.format, input.message]))
    .digest("hex");

  const phase = <T>(operation: () => Promise<T>) =>
    runInTenantPhase({ organizationId, userId }, async () => {
      // The legacy flag-off path still uses these existing owner policies.
      await db.execute(sql`
      SELECT set_config('app.organization_id', ${organizationId}, true),
             set_config('app.user_id', ${userId}, true)
    `);
      return operation();
    });

  const replay = await phase(async () => {
    const [lock] = await db.execute<{ acquired: boolean }>(sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(
        ${`agent-export:${organizationId}:${userId}:${key}`}, 0
      )) AS acquired
    `);
    if (!lock?.acquired) {
      return Response.json(
        { error: "agent_export_in_progress" },
        { status: 409, headers: responseHeaders }
      );
    }
    const [saved] = await db.execute<{
      fingerprint: string;
      responseBody: string;
    }>(sql`
      SELECT "fingerprint", "responseBody" FROM "AgentExportReplay"
      WHERE "organizationId" = ${organizationId}::uuid AND "userId" = ${userId}::uuid
        AND "requestKey" = ${key}::uuid
    `);
    if (saved) {
      if (saved.fingerprint !== fingerprint) {
        return Response.json(
          { error: "agent_export_key_conflict" },
          { status: 409, headers: responseHeaders }
        );
      }
      if (saved.responseBody === "") {
        return Response.json(
          { error: "agent_export_in_progress" },
          { status: 409, headers: responseHeaders }
        );
      }
      return new Response(saved.responseBody, { headers: responseHeaders });
    }
    await db.execute(sql`
      INSERT INTO "AgentExportReplay" ("organizationId", "userId", "requestKey", "fingerprint", "responseBody")
      VALUES (${organizationId}::uuid, ${userId}::uuid, ${key}::uuid, ${fingerprint}, '')
    `);
    return null;
  });
  if (replay) {
    return replay;
  }

  // No database transaction is held during n8n generation, rendering or Blob I/O.
  // An exception leaves the durable claim pending because the outcome is unknown.
  let externalWorkStarted = false;
  const response = await work(() => {
    externalWorkStarted = true;
  });
  if (!response.ok) {
    // A route can turn a provider timeout, malformed response or later export
    // failure into a handled 502. That does not establish that no work was done.
    if (externalWorkStarted) {
      return response;
    }
    await phase(() =>
      db.execute(sql`
      DELETE FROM "AgentExportReplay"
      WHERE "organizationId" = ${organizationId}::uuid AND "userId" = ${userId}::uuid
        AND "requestKey" = ${key}::uuid AND "fingerprint" = ${fingerprint} AND "responseBody" = ''
    `)
    );
    return response;
  }

  const body = await response.clone().text();
  if (!body) {
    throw new Error("agent_export_empty_response");
  }
  await phase(async () => {
    const saved = await db.execute(sql`
      UPDATE "AgentExportReplay" SET "responseBody" = ${body}
      WHERE "organizationId" = ${organizationId}::uuid AND "userId" = ${userId}::uuid
        AND "requestKey" = ${key}::uuid AND "fingerprint" = ${fingerprint} AND "responseBody" = ''
      RETURNING "requestKey"
    `);
    if (!saved.length) {
      throw new Error("agent_export_claim_lost");
    }
  });
  return response;
}
