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

// Keep private site revisions out of the workspace project list. Only mutate
// the ZOOKA Sites namespace and compare versions before starting external work.
export async function loadSite(org: string, id: string) {
  const q = sql();
  const rows = await q<
    { customDomain: string | null; state: unknown; registered?: string }[]
  >`
 SELECT "customDomain","templateConfig"::jsonb->'zookaSite' AS state,
 (SELECT entry.value->>'domain' FROM jsonb_each(coalesce("templateConfig"::jsonb->'domainOrders','{}')) entry
 WHERE entry.value->>'status'='confirmed' AND entry.value->'offer'->>'operation'='REGISTER'
 AND (entry.value->>'at')::timestamptz > now()-interval '1 day' ORDER BY entry.value->>'at' DESC LIMIT 1) AS registered
 FROM "Project" WHERE "organizationId"=${org} AND "id"=${id}`;
  return rows[0] ?? null;
}

export async function replaceSite(
  org: string,
  id: string,
  version: number,
  state: object
) {
  const q = sql();
  const rows = await q`UPDATE "Project" SET
 "templateConfig"=jsonb_set(coalesce("templateConfig"::jsonb,'{}'::jsonb),'{zookaSite}',${JSON.stringify(state)}::text::jsonb)::json,
 "updatedAt"=now()
 WHERE "organizationId"=${org} AND "id"=${id}
 AND ("templateConfig" IS NULL OR jsonb_typeof("templateConfig"::jsonb)='object')
 AND coalesce(("templateConfig"::jsonb #>> '{zookaSite,version}')::int,0)=${version}
 RETURNING "id"`;
  return rows.length === 1;
}

// One short-lived offer per site. Lock the billing operation across sites in
// the same workspace, commit before sending and retain uncertain attempts.
export async function storeOffer(org: string, id: string, offer: object) {
  const q = sql();
  const rows =
    await q`UPDATE "Project" SET "templateConfig"=jsonb_set(coalesce("templateConfig"::jsonb,'{}'),'{domainOffer}',${JSON.stringify(offer)}::text::jsonb)::json
 WHERE "id"=${id} AND "organizationId"=${org} AND ("templateConfig" IS NULL OR jsonb_typeof("templateConfig"::jsonb)='object') RETURNING "id"`;
  return rows.length === 1;
}
export async function claimOffer(
  org: string,
  id: string,
  key: string,
  offer: object
) {
  const q = sql();
  return q.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${org + key},0))`;
    const rows = await tx`UPDATE "Project" SET "templateConfig"=(
 ("templateConfig"::jsonb-'domainOffer') || jsonb_build_object('domainOrders',coalesce("templateConfig"::jsonb->'domainOrders','{}') || jsonb_build_object(${key}::text,jsonb_build_object('status','pending','offer',${JSON.stringify(offer)}::text::jsonb,'at',now()))))::json
 WHERE "id"=${id} AND "organizationId"=${org} AND "templateConfig"::jsonb->'domainOffer'=${JSON.stringify(offer)}::text::jsonb
 AND NOT EXISTS (SELECT 1 FROM "Project" WHERE "organizationId"=${org} AND ("templateConfig"::jsonb->'domainOrders') ? ${key})
 RETURNING "id"`;
    return rows.length === 1;
  });
}
export async function receipt(
  org: string,
  id: string,
  key: string,
  result: object
) {
  const q = sql();
  const rows =
    await q`UPDATE "Project" SET "templateConfig"=jsonb_set("templateConfig"::jsonb,ARRAY['domainOrders',${key}::text],("templateConfig"::jsonb->'domainOrders'->${key}::text)||${JSON.stringify(result)}::text::jsonb)::json
 WHERE "organizationId"=${org} AND "id"=${id} AND "templateConfig"::jsonb->'domainOrders'->${key}::text->>'status'='pending' RETURNING "id"`;
  return rows.length === 1;
}
