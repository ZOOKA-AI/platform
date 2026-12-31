import { readFileSync } from "node:fs";

/** Complete additive actor migration for older focused Commander fixtures. */
export async function applyTaskActorFixture(pg: {
  exec(sql: string): Promise<unknown>;
}) {
  await pg.exec(
    'create table if not exists "Organization" (id uuid primary key); create table if not exists "User" (id uuid primary key);'
  );
  await pg.exec(
    readFileSync("lib/db/migrations/0029_workspace_secrets.sql", "utf8")
  );
  await pg.exec(`create table if not exists "OrganizationMember" (
    "organizationId" uuid, "userId" uuid, role text,
    primary key ("organizationId", "userId")
  );`);
  await pg.exec(
    readFileSync("lib/db/migrations/pending/0034_agent_execution.sql", "utf8")
  );
  await pg.exec(
    readFileSync(
      "lib/db/migrations/pending/0083_task_actor_identity.sql",
      "utf8"
    )
  );
}
