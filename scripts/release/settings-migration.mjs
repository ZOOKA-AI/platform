import { createHash } from "node:crypto";
import {
  SETTINGS_BOOTSTRAP_ACCESS,
  SETTINGS_PREDICATE,
} from "../../lib/db/settings-scope.mjs";

// Only these two previously executed SQL files may take this path. A change
// in their source, target schema or access policy requires explicit review.
const targets = new Map([
  [
    "pending/0091_password_factor.sql",
    {
      id: 91,
      update: ["last_step"],
      table: "account_password_factor",
      digest:
        "83ea18ff86652455d09e2da978eadae0a0cb65526d8a8a047cbf1960c27a1afd",
      columns: "user_id:uuid,envelope:text,recovery_hash:text,last_step:bigint",
      checks: "",
    },
  ],
  [
    "pending/0092_account_profile.sql",
    {
      id: 92,
      update: ["display_name", "photo"],
      table: "account_profile",
      digest:
        "3eff54856ea3abaabbae5de06c6645397833ce65849f5c2afdcfa315dcc87ac6",
      columns: "user_id:uuid,display_name:text,photo:text",
      checks: "(length(display_name) <= 60),(length(photo) <= 48000)",
    },
  ],
]);

// Server-only service roles must have no path to or from an untrusted role.
// An installation without the bootstrap role keeps its owner-only contract.
async function restrictedService(tx) {
  const [role] = await tx.unsafe(`
    SELECT rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolinherit
      OR rolcreaterole OR rolcreatedb OR rolreplication)
      AND oid <> current_user::regrole
      AND NOT pg_catalog.has_schema_privilege(oid, 'public', 'CREATE')
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m
        WHERE m.member = r.oid OR (m.roleid = r.oid AND m.member <> current_user::regrole))
      AS safe
    FROM pg_catalog.pg_roles r WHERE rolname = 'zooka_service'`);
  if (!role) {
    return false;
  }
  if (!role.safe) {
    throw new Error("settings_service_unsafe");
  }
  const [bootstrap] = await tx.unsafe(`
    SELECT ${SETTINGS_BOOTSTRAP_ACCESS} AS trusted
    FROM pg_catalog.pg_class c WHERE c.oid = 'public."User"'::regclass`);
  if (bootstrap?.trusted !== true) {
    throw new Error("settings_service_unsafe");
  }
  return true;
}

// The ACL and policy are a single contract. No extra role, grant option,
// column, policy, or missing privilege is allowed on replay.
function verifyAccess(service, target) {
  const common = `SELECT FROM pg_catalog.aclexplode(c.relacl) g
    WHERE g.grantee <> c.relowner`;
  const columns = `SELECT FROM attrs a, LATERAL pg_catalog.aclexplode(a.attacl) g
    WHERE g.grantee <> c.relowner`;
  if (!service) {
    return `NOT EXISTS (${common}) AND NOT EXISTS (${columns})
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_policy WHERE polrelid = c.oid)`;
  }
  const other = `g.grantee <> 'zooka_service'::regrole OR g.is_grantable
    OR g.grantor <> c.relowner`;
  const predicate = SETTINGS_PREDICATE.replaceAll("'", "''");
  return `
    (SELECT count(*) = 1 AND bool_and(polname = 'zooka_settings_actor'
      AND polcmd = '*' AND polpermissive AND polwithcheck IS NULL
      AND polroles = ARRAY['zooka_service'::regrole::oid]
      AND pg_catalog.pg_get_expr(polqual, polrelid) = '${predicate}')
     FROM pg_catalog.pg_policy WHERE polrelid = c.oid)
    AND NOT EXISTS (${common} AND (${other} OR g.privilege_type NOT IN ('SELECT','INSERT','DELETE')))
    AND (SELECT count(*) FROM pg_catalog.aclexplode(c.relacl) g
      WHERE g.grantee = 'zooka_service'::regrole) = 3
    AND NOT EXISTS (${columns} AND (${other} OR g.privilege_type <> 'UPDATE'
      OR a.attname NOT IN ('${target.update.join("','")}')))
    AND (SELECT count(*) FROM attrs a, LATERAL pg_catalog.aclexplode(a.attacl) g
      WHERE g.grantee = 'zooka_service'::regrole) = ${target.update.length}`;
}

// Caller owns the file transaction. Never infer a successful migration from
// relation existence alone. Do not repair drift, alter roles or read user rows.
export async function applySettingsMigration(tx, name, contents) {
  const target = targets.get(name.replace(/^lib\/db\/migrations\//, ""));
  if (!target) {
    return null;
  }
  if (createHash("sha256").update(contents).digest("hex") !== target.digest) {
    throw new Error("settings_migration_source_changed");
  }
  // Every identifier below is from the fixed map, never from a CLI argument.
  const table = `public.${target.table}`;
  await tx.unsafe("SET LOCAL lock_timeout = '5s'");
  await tx.unsafe(`SELECT pg_catalog.pg_advisory_xact_lock(579, ${target.id})`);
  const [prior] = await tx.unsafe(
    `SELECT pg_catalog.to_regclass('${table}') IS NOT NULL AS present`
  );
  const service = await restrictedService(tx);
  if (!prior.present) {
    await tx.unsafe(contents);
    // The pinned SQL handles PUBLIC, anon and authenticated. Restrict the
    // remaining known default grants only on the table we just created.
    await tx.unsafe(`
      DO $$
      BEGIN
        IF current_user <> 'service_role' AND pg_catalog.to_regrole('service_role') IS NOT NULL THEN
          REVOKE ALL ON TABLE ${table} FROM service_role;
        END IF;
        IF current_user <> 'engineer_ro' AND pg_catalog.to_regrole('engineer_ro') IS NOT NULL THEN
          REVOKE ALL ON TABLE ${table} FROM engineer_ro;
        END IF;
      END $$;`);
    if (service) {
      await tx.unsafe(`
        CREATE POLICY zooka_settings_actor ON ${table} FOR ALL TO zooka_service
          USING (user_id::text = pg_catalog.current_setting('zooka.settings_user', true));
        GRANT SELECT, INSERT, DELETE, UPDATE (${target.update.join(", ")})
          ON TABLE ${table} TO zooka_service;`);
    }
  }
  await tx.unsafe(`LOCK TABLE ONLY ${table} IN SHARE ROW EXCLUSIVE MODE`);
  const [shape] = await tx.unsafe(`
    WITH target AS (
      SELECT * FROM pg_catalog.pg_class WHERE oid = '${table}'::regclass
    ), attrs AS (
      SELECT * FROM pg_catalog.pg_attribute
      WHERE attrelid = (SELECT oid FROM target) AND attnum > 0
    ), constraints AS (
      SELECT * FROM pg_catalog.pg_constraint
      WHERE conrelid = (SELECT oid FROM target) AND contype <> 'n'
    )
    SELECT
      (SELECT string_agg(attname::text || ':' || pg_catalog.format_type(atttypid, atttypmod), ',' ORDER BY attnum)
        FROM attrs) AS columns,
      (SELECT coalesce(string_agg(pg_catalog.pg_get_expr(conbin, conrelid), ',' ORDER BY conkey), '')
        FROM constraints WHERE contype = 'c') AS checks,
      c.relkind = 'r' AND c.relpersistence = 'p' AND NOT c.relispartition
        AND c.relowner = current_user::regrole AND c.relrowsecurity AND NOT c.relforcerowsecurity
        AND NOT c.relhasrules AND (${verifyAccess(service, target)})
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = c.oid AND NOT tgisinternal)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_inherits WHERE inhrelid = c.oid OR inhparent = c.oid)
        AND NOT EXISTS (SELECT FROM attrs WHERE attisdropped OR NOT attnotnull OR atthasdef
          OR attidentity <> '' OR attgenerated <> '')
        AND NOT EXISTS (SELECT FROM constraints WHERE NOT convalidated OR condeferrable
          OR contype NOT IN ('p','f','c'))
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_index WHERE indrelid = c.oid
          AND (NOT indisvalid OR (indisunique AND NOT indisprimary)))
        AND EXISTS (SELECT FROM constraints WHERE contype = 'p' AND conkey = ARRAY[1]::smallint[])
        AND (SELECT count(*) FROM constraints WHERE contype = 'f') = 1
        AND EXISTS (SELECT FROM constraints f JOIN pg_catalog.pg_attribute u
          ON u.attrelid = f.confrelid AND u.attname = 'id' AND NOT u.attisdropped
          WHERE f.contype = 'f' AND f.conkey = ARRAY[1]::smallint[]
            AND f.confrelid = 'public."User"'::regclass AND f.confkey = ARRAY[u.attnum]
            AND f.confdeltype = 'c' AND f.confupdtype = 'a' AND f.confmatchtype = 's') AS compatible
    FROM target c`);
  if (
    !shape?.compatible ||
    shape.columns !== target.columns ||
    shape.checks !== target.checks
  ) {
    throw new Error("settings_migration_incompatible");
  }
  return prior.present ? "verified" : "applied";
}
