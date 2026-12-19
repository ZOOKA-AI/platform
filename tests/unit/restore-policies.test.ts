import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import {
  policyBindings,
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
