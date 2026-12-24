import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import {
  drillGrantsClear,
  policyBindings,
  policyBindingsMatch,
  prepareDrillRoles,
} from "../../scripts/release/restore-policies.mjs";

it("restores both named policy targets without logins or privileges and detects drift", async () => {
  const db = new PGlite();
  const bindings = async () => (await db.query(policyBindings)).rows;
  try {
    await db.exec("CREATE TABLE sample (id int); CREATE TABLE closed (id int)");
    const policy =
      "CREATE POLICY sample_owner ON sample TO zooka_app, zooka_finance USING (id > 0) WITH CHECK (id > 0)";
    await expect(db.exec(policy)).rejects.toMatchObject({ code: "42704" });
    await db.exec(prepareDrillRoles());
    await db.exec(prepareDrillRoles());
    await db.exec(policy);
    const roles = await db.query(`
      SELECT rolname FROM pg_roles
      WHERE rolname IN ('zooka_app','zooka_finance')
        AND NOT (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls)
        AND NOT has_table_privilege(oid, 'sample', 'SELECT,INSERT,UPDATE,DELETE')`);
    expect(roles.rows).toHaveLength(2);
    const before = await bindings();
    expect(before).toContainEqual(
      expect.objectContaining({
        relation: "sample",
        targets: ["zooka_app", "zooka_finance"],
        using_expression: expect.any(String),
        check_expression: expect.any(String),
      })
    );
    // Keep the policy name, command and role targets unchanged while altering
    // only each expression. A restore with weakened predicates must fail.
    await db.exec("ALTER POLICY sample_owner ON sample USING (id >= 0)");
    expect(await bindings()).not.toEqual(before);
    await db.exec("ALTER POLICY sample_owner ON sample USING (id > 0)");
    expect(await bindings()).toEqual(before);
    await db.exec("ALTER POLICY sample_owner ON sample WITH CHECK (id >= 0)");
    expect(await bindings()).not.toEqual(before);
    await db.exec("ALTER POLICY sample_owner ON sample WITH CHECK (id > 0)");
    expect(await bindings()).toEqual(before);
    await db.exec("ALTER TABLE closed ENABLE ROW LEVEL SECURITY");
    const secured = await bindings();
    expect(secured).not.toEqual(before);
    await db.exec("ALTER POLICY sample_owner ON sample TO zooka_app");
    expect(await bindings()).not.toEqual(secured);
  } finally {
    await db.close();
  }
}, 30_000);

it("recreates the EU policy targets in a fresh drill without importing database access", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "CREATE TABLE eu_sample (id int); ALTER TABLE eu_sample ENABLE ROW LEVEL SECURITY"
    );
    await db.exec(prepareDrillRoles());
    await db.exec(prepareDrillRoles());
    await db.exec(
      "CREATE POLICY eu_scope ON eu_sample FOR SELECT TO zooka_primary, zooka_platform USING (false)"
    );
    const roles = await db.query(`
      SELECT r.rolname FROM pg_roles r
      WHERE r.rolname IN ('zooka_primary','zooka_platform')
      AND NOT (r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls
        OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
      AND NOT has_table_privilege(r.oid,'eu_sample','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      AND NOT has_any_column_privilege(r.oid,'eu_sample','SELECT,INSERT,UPDATE,REFERENCES')`);
    expect(roles.rows).toHaveLength(2);
    const snapshot = async () => (await db.query(policyBindings)).rows;
    const before = await snapshot();
    expect(before).toContainEqual(
      expect.objectContaining({
        relation: "eu_sample",
        enabled: true,
        cmd: "SELECT",
        targets: ["zooka_platform", "zooka_primary"],
      })
    );
    await db.exec("ALTER POLICY eu_scope ON eu_sample TO zooka_primary");
    expect(await snapshot()).not.toEqual(before);
  } finally {
    await db.close();
  }
}, 30_000);

it("detects isolated table and column grants without changing policy bindings", async () => {
  const db = new PGlite();
  try {
    await db.exec(prepareDrillRoles());
    await db.exec("CREATE TABLE sample (id int, label text)");
    const clear = async () => (await db.query(drillGrantsClear)).rows;
    const before = (await db.query(policyBindings)).rows;
    expect(await clear()).toEqual([{ clear: true }]);
    await db.exec("GRANT SELECT ON sample TO PUBLIC");
    expect(await clear()).toEqual([{ clear: false }]);
    await db.exec("REVOKE SELECT ON sample FROM PUBLIC");
    expect(await clear()).toEqual([{ clear: true }]);
    await db.exec(
      "GRANT UPDATE (label) ON sample TO zooka_runtime WITH GRANT OPTION"
    );
    expect(await clear()).toEqual([{ clear: false }]);
    expect((await db.query(policyBindings)).rows).toEqual(before);
    await db.exec("REVOKE UPDATE (label) ON sample FROM zooka_runtime");
    expect(await clear()).toEqual([{ clear: true }]);
  } finally {
    await db.close();
  }
}, 30_000);

it("accepts only the exact scheduler CHECK cast rewrite observed on PostgreSQL 17", () => {
  const source = {
    relation: "SchedulerRun",
    enabled: true,
    forced: false,
    policyname: "scheduler_run_update",
    cmd: "UPDATE",
    permissive: "PERMISSIVE",
    targets: ["zooka_platform"],
    using_expression: "true",
    check_expression:
      "((status)::text = ANY ((ARRAY['finished'::character varying, 'idle'::character varying, 'failed'::character varying])::text[]))",
  };
  const restored = {
    ...source,
    check_expression:
      "((status)::text = ANY (ARRAY[('finished'::character varying)::text, ('idle'::character varying)::text, ('failed'::character varying)::text]))",
  };
  expect(policyBindingsMatch([source], [source])).toBe(true);
  expect(policyBindingsMatch([source], [restored])).toBe(true);
  expect(policyBindingsMatch([restored], [source])).toBe(false);
  for (const other of [
    { relation: "Other" },
    { policyname: "other" },
    { cmd: "ALL" },
    { targets: ["zooka_runtime"] },
    { targets: ["zooka_platform", "zooka_runtime"] },
  ]) {
    expect(
      policyBindingsMatch(
        [{ ...source, ...other }],
        [{ ...restored, ...other }]
      )
    ).toBe(false);
  }
  for (const change of [
    { using_expression: "false" },
    { forced: true },
    { enabled: false },
    { permissive: "RESTRICTIVE" },
    { check_expression: "true" },
    { check_expression: null },
    { check_expression: restored.check_expression.replace("idle", "running") },
  ]) {
    expect(policyBindingsMatch([source], [{ ...restored, ...change }])).toBe(
      false
    );
  }
  expect(
    policyBindingsMatch(
      [
        {
          ...source,
          check_expression: source.check_expression.replace("failed", "other"),
        },
      ],
      [restored]
    )
  ).toBe(false);
  expect(policyBindingsMatch([source], [])).toBe(false);
  expect(policyBindingsMatch([], [restored])).toBe(false);
});
