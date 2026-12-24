import assert from "node:assert/strict";
import postgres from "postgres";
import { afterAll, beforeAll, describe, test } from "vitest";

import {
  createOrRotateReadOnlyRole,
  revokeReadOnlyRole,
} from "@/lib/admin/engineer-access";

/**
 * The engineer role on a real server: what the catalog says it can do after the grant runs.
 * Owner rule (migration 0074): no RLS bypass, no writes, no sensitive tables.
 */

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const ROLE = "engineer_ro_t283";
const SCHEMA_TABLES = [
  "User",
  "AgentTask",
  "IntegrationToken",
  "personal_integration_connection",
  "GoogleDriveConnection",
  "agent_memory",
  "Message_v2",
  "PlatformFlag",
];

describe.skipIf(!ADMIN)("engineer read-only role on real PostgreSQL", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = postgres(ADMIN as string, { max: 1 });
    await admin.unsafe("select pg_advisory_lock(727283)");
    for (const table of SCHEMA_TABLES) {
      await admin.unsafe(
        `create table if not exists public."${table}" (id int)`
      );
    }
    const [db] = await admin`select current_database() as name`;
    const exists =
      (await admin`select 1 from pg_roles where rolname = ${ROLE}`).length > 0;
    for (const statement of createOrRotateReadOnlyRole(
      ROLE,
      "A1".repeat(16),
      exists
    )) {
      await admin.unsafe(
        statement.replace("on database postgres", `on database "${db.name}"`)
      );
    }
  }, 60_000);

  afterAll(async () => {
    const [db] = await admin`select current_database() as name`;
    for (const statement of revokeReadOnlyRole(ROLE)) {
      await admin
        .unsafe(
          statement.replace("on database postgres", `on database "${db.name}"`)
        )
        .catch(() => undefined);
    }
    await admin
      .unsafe("select pg_advisory_unlock(727283)")
      .catch(() => undefined);
    await admin.end();
  });

  test("cannot bypass RLS", async () => {
    const [row] =
      await admin`select rolbypassrls, rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname = ${ROLE}`;
    assert.deepEqual(
      { ...row },
      {
        rolbypassrls: false,
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
      }
    );
  });

  test("cannot read sensitive tables, can read platform tables", async () => {
    const can = async (table: string) => {
      const [r] =
        await admin`select has_table_privilege(${ROLE}, ${`public."${table}"`}, 'SELECT') as ok`;
      return r.ok;
    };
    assert.equal(await can("User"), false);
    assert.equal(await can("IntegrationToken"), false);
    assert.equal(await can("personal_integration_connection"), false);
    assert.equal(await can("GoogleDriveConnection"), false);
    assert.equal(await can("agent_memory"), false);
    assert.equal(await can("Message_v2"), false);
    assert.equal(await can("PlatformFlag"), true);
    assert.equal(await can("AgentTask"), true);
  });

  test("holds no write privilege on any table", async () => {
    const rows = await admin`
      select table_name, privilege_type from information_schema.role_table_grants
      where grantee = ${ROLE} and table_schema = 'public'
        and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')`;
    assert.deepEqual(rows.length, 0);
  });

  test("a table created later is not readable by default", async () => {
    await admin.unsafe(
      `create table if not exists public."LaterTable283" (id int)`
    );
    const [r] =
      await admin`select has_table_privilege(${ROLE}, 'public."LaterTable283"', 'SELECT') as ok`;
    assert.equal(r.ok, false);
    await admin.unsafe(`drop table if exists public."LaterTable283"`);
  });
});
