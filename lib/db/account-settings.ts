import "server-only";
import { sql } from "drizzle-orm";
import { adminDb } from "./queries";
import { SETTINGS_PREDICATE } from "./settings-scope.mjs";

export type SettingsStore = Pick<ReturnType<typeof adminDb>, "execute">;

// The caller supplies the authenticated session id or the user id selected by
// password verification. A request body is never the source of this setting.
export async function withAccountSettings<T>(
  actor: string,
  kind: "factor" | "profile",
  work: (store: SettingsStore) => Promise<T>,
  missing?: () => T
): Promise<T> {
  const table =
    kind === "factor" ? "account_password_factor" : "account_profile";
  const relation = `public.${table}`;
  const error =
    kind === "factor"
      ? "factor_store_unavailable"
      : "profile_store_unavailable";
  return await adminDb().transaction(async (tx) => {
    const [schema] = await tx.execute<{ installed: boolean }>(sql`
      SELECT pg_catalog.to_regclass(${relation}) IS NOT NULL AS installed
    `);
    if (schema?.installed === false && missing) {
      return missing();
    }
    if (schema?.installed !== true) {
      throw new Error(error);
    }
    // Keep policy DDL from racing the check and the lookup. Never interpret
    // a row hidden by an unknown policy as an account without a second factor.
    await tx.execute(
      sql`LOCK TABLE public.${sql.identifier(table)} IN ACCESS SHARE MODE`
    );
    const [guard] = await tx.execute<{ allowed: boolean; actor: string }>(sql`
      SELECT pg_catalog.set_config('zooka.settings_user', ${actor}::uuid::text, true) AS actor,
        c.relkind = 'r' AND c.relrowsecurity AND NOT c.relforcerowsecurity
        AND CASE WHEN current_user = 'zooka_service' THEN
          pg_catalog.row_security_active(c.oid)
          AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
          AND NOT pg_catalog.has_schema_privilege(r.oid, 'public', 'CREATE')
          AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m
            WHERE m.member = r.oid OR (m.roleid = r.oid AND m.member <> c.relowner))
          AND (SELECT count(*) = 1 AND bool_and(
            p.polname = 'zooka_settings_actor' AND p.polcmd = '*' AND p.polpermissive
            AND p.polroles = ARRAY[r.oid] AND p.polwithcheck IS NULL
            AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = ${SETTINGS_PREDICATE})
            FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
        ELSE c.relowner = r.oid AND NOT pg_catalog.row_security_active(c.oid)
        END AS allowed
      FROM pg_catalog.pg_class c CROSS JOIN pg_catalog.pg_roles r
      WHERE c.oid = pg_catalog.to_regclass(${relation}) AND r.rolname = current_user
    `);
    if (guard?.allowed !== true || guard.actor !== actor.toLowerCase()) {
      throw new Error(error);
    }
    return work(tx);
  });
}
