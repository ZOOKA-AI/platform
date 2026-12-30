import "server-only";

import { z } from "zod";
import {
  type TenantRunner,
  type TenantTx,
  withTenantScope,
} from "@/lib/db/tenant";
import type { McpRegistry } from "@/lib/mcp/client-adapter";
import type { WorkflowAuthority } from "./workflow-automation";

const routeScope = "/orphansservice" as const;

interface Context {
  organizationId: string;
  userId: string;
  runner: TenantRunner;
}

/** Only a separately provisioned, reviewed public referral catalogue is exposed.
 * The endpoint and token are service deployment settings; chat never selects them.
 * No personal records or free text can cross this MCP interface.
 */
function isolatedCatalogue(organizationId: string): McpRegistry {
  const endpoint = process.env.ORPHANS_PUBLIC_CATALOGUE_MCP_URL;
  if (!endpoint || !process.env.ORPHANS_PUBLIC_CATALOGUE_MCP_TOKEN) {
    return new Map();
  }
  try {
    const parsed = new URL(endpoint);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      parsed.search ||
      parsed.hostname === "connector.get-ryze.ai" ||
      parsed.href !== endpoint
    ) {
      return new Map();
    }
  } catch {
    return new Map();
  }
  const entry = z.object({
    id: z.string().regex(/^[a-z0-9_-]{1,64}$/),
    kind: z.enum(["education", "health", "housing", "legal", "welfare"]),
  });
  return new Map([
    [
      "orphans_service_directory",
      {
        endpoint,
        token: async (org) =>
          org === organizationId &&
          process.env.ORPHANS_PUBLIC_CATALOGUE_MCP_TOKEN
            ? {
                ok: true,
                token: process.env.ORPHANS_PUBLIC_CATALOGUE_MCP_TOKEN,
              }
            : { ok: false, code: "not_connected" },
        reads: new Map([
          [
            "list_services",
            {
              toolName: "list_public_services",
              arguments: z.object({}).strict(),
              project: (raw) => {
                const parsed = z
                  .object({ services: z.array(entry).max(256) })
                  .parse(raw);
                return {
                  services: parsed.services.slice(0, 25),
                  truncated: parsed.services.length > 25,
                };
              },
            },
          ],
        ]),
      },
    ],
  ]);
}

export function createOrphansWorkflowAuthority({
  organizationId,
  userId,
  runner,
}: Context): WorkflowAuthority {
  // Both the private service deployment and the authenticated subject must be bound.
  const bound = () =>
    process.env.ORPHANS_WORKFLOW_ORGANIZATION_ID === organizationId;
  function scoped<T>(work: (tx: TenantTx) => Promise<T>) {
    return withTenantScope(runner, { organizationId, userId }, async (tx) => {
      await tx.query(
        "select set_config('app.route_scope','/orphansservice',true)"
      );
      const role = await tx.query<{ role: string }>(
        "select current_user as role"
      );
      if (role.rows[0]?.role !== "zooka_runtime" || !bound()) {
        throw new Error("isolated_scope_unavailable");
      }
      return work(tx);
    });
  }
  return {
    routeScope,
    organizationId,
    userId,
    mcpServers: bound() ? isolatedCatalogue(organizationId) : new Map(),
    // The sole current registered catalogue uses a dedicated deployment token and no DB callback.
    // Any future DB operations must go through 'scoped', never through a platform default client.
    runDb: async () => {
      throw new Error("isolated_database_callback_not_registered");
    },
    canUse: async (manage) => {
      if (!bound() || process.env.ORPHANS_WORKFLOW_EMERGENCY_STOP === "1") {
        return false;
      }
      const { rows } = await scoped((tx) =>
        tx.query<{ permitted: boolean }>(
          `
        SELECT (NOT p.stopped AND g."validUntil">now() AND
          CASE WHEN $3::boolean THEN g."manageWorkflows" ELSE g."readMcp" END) AS permitted
        FROM public."OrphansWorkflowGrant" g JOIN public."OrphansWorkflowPolicy" p USING ("organizationId")
        JOIN public."OrganizationMember" m USING ("organizationId","userId")
        WHERE g."organizationId"=$1::uuid AND g."userId"=$2::uuid`,
          [organizationId, userId, manage]
        )
      );
      return rows[0]?.permitted === true;
    },
    readSecret: async (key) => {
      if (!bound()) {
        return null;
      }
      if (key === "N8N_APPROVED_WORKFLOWS") {
        return process.env.ORPHANS_N8N_APPROVED_WORKFLOWS ?? null;
      }
      if (key === "N8N_WEBHOOK_TOKEN") {
        return process.env.ORPHANS_N8N_WEBHOOK_TOKEN ?? null;
      }
      return null;
    },
    n8nCredentials: async () => {
      const baseUrl = process.env.ORPHANS_N8N_ORIGIN,
        apiKey = process.env.ORPHANS_N8N_API_KEY;
      return bound() && baseUrl && apiKey ? { baseUrl, apiKey } : null;
    },
    verifiedCostEvidence: async () =>
      bound() ? (process.env.ORPHANS_N8N_UNMETERED_DELIVERIES ?? null) : null,
    claim: async (key, fingerprint) => {
      const { rows } = await scoped((tx) =>
        tx.query(
          `INSERT INTO public."OrphansWorkflowReceipt"
        ("organizationId","userId","externalId",fingerprint,stage) VALUES ($1,$2,$3,$4,'claimed')
        ON CONFLICT ("organizationId","externalId") DO NOTHING RETURNING "externalId"`,
          [organizationId, userId, key, fingerprint]
        )
      );
      return rows.length === 1;
    },
    receipt: async (key) => {
      const { rows } = await scoped((tx) =>
        tx.query(
          `SELECT fingerprint,stage,"httpStatus" FROM public."OrphansWorkflowReceipt"
        WHERE "organizationId"=$1 AND "userId"=$2 AND "externalId"=$3`,
          [organizationId, userId, key]
        )
      );
      return rows[0] ?? null;
    },
    accept: async (key, fingerprint, status) => {
      const { rows } = await scoped((tx) =>
        tx.query(
          `UPDATE public."OrphansWorkflowReceipt" SET stage='accepted',"httpStatus"=$5
        WHERE "organizationId"=$1 AND "userId"=$2 AND "externalId"=$3 AND fingerprint=$4 AND stage='claimed'
        RETURNING "externalId"`,
          [organizationId, userId, key, fingerprint, status]
        )
      );
      if (rows.length !== 1) {
        throw new Error("isolated_receipt_not_recorded");
      }
    },
  };
}
