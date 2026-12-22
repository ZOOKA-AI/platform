import postgres from "postgres";
import { holdUntilIdle, poolLifecycleOptions } from "@/lib/db/pool-lifecycle";
import { primaryDatabaseUrl } from "./connection-policy";
import { postgresTlsOptions } from "./tls-options.mjs";

/**
 * مشاريع العملاء (PaaS): كل صف يمثل موقعاً معزولاً تحت مظلة Zooka.
 * Schema changes are reviewed migrations, never request-time DDL.
 */

let client: ReturnType<typeof postgres> | null = null;

function sql() {
  // Called once per query (the pool is used as a tagged template): keep the instance awake
  // until idle connections close. See lib/db/pool-lifecycle.ts.
  holdUntilIdle();
  if (client) {
    return client;
  }
  const url = primaryDatabaseUrl();
  if (!url) {
    throw new Error("POSTGRES_URL is not configured");
  }
  client = postgres(url, {
    max: 1,
    prepare: false,
    ...poolLifecycleOptions(),
    ...postgresTlsOptions(url),
  });
  return client;
}

export interface ProjectRow {
  id: string;
  organizationId: string;
  createdBy: string | null;
  name: string;
  subdomain: string;
  customDomain: string | null;
  status: string;
  templateId: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listProjects(organizationId: string) {
  const q = sql();
  return await q<ProjectRow[]>`
    SELECT "id", "organizationId", "createdBy", "name", "subdomain",
           "customDomain", "status", "templateId", "createdAt", "updatedAt"
    FROM "Project"
    WHERE "organizationId" = ${organizationId}
    ORDER BY "createdAt" DESC`;
}

export async function createProject(input: {
  organizationId: string;
  createdBy: string | null;
  name: string;
  subdomain: string;
  templateId: string | null;
}) {
  const q = sql();
  const rows = await q<ProjectRow[]>`
    INSERT INTO "Project" ("organizationId", "createdBy", "name", "subdomain", "status", "templateId")
    VALUES (${input.organizationId}, ${input.createdBy}, ${input.name}, ${input.subdomain},
            'CREATING', ${input.templateId})
    RETURNING "id", "organizationId", "createdBy", "name", "subdomain",
              "customDomain", "status", "templateId", "createdAt", "updatedAt"`;
  return rows[0];
}

export async function attachDomain(
  projectId: string,
  organizationId: string,
  customDomain: string
) {
  const q = sql();
  return q.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${customDomain},0))`;
    const rows = await tx<ProjectRow[]>`
      UPDATE "Project" SET "customDomain"=${customDomain},"updatedAt"=now()
      WHERE "id"=${projectId} AND "organizationId"=${organizationId}
      AND "status"='CREATING' AND "customDomain" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "Project" WHERE lower("customDomain")=${customDomain})
      RETURNING "id","organizationId","name","subdomain","customDomain","status"`;
    return rows[0] ?? null;
  });
}
