import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { register } from "tsx/esm/api";
import { git } from "./candidate.mjs";

// Prior source named in docs/runbooks/v6-production-acceptance-rollback.md.
// Only the Commander database path is exercised, with the candidate's locked
// packages. Never load the application's shared connection or any env file.
export const rollbackRevision = "4b0b31bce2c49754d95f55a94f270d9e03437ff3";

async function priorCommander(release) {
  git("merge-base", "--is-ancestor", rollbackRevision, release);
  const root = mkdtempSync(join(tmpdir(), "pg17-commander-"));
  try {
    for (const path of [
      "tsconfig.json",
      "lib/agents/command-center.ts",
      "lib/agents/pagination.ts",
      "lib/agents/skill-snapshot.ts",
      "lib/agents/tool-policy.ts",
      "lib/db/schema.ts",
      "lib/db/tenant-context.ts",
      "lib/workspace/skills/validation.ts",
    ]) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, git("show", `${rollbackRevision}:${path}`));
    }
    writeFileSync(join(root, "package.json"), '{"type":"module"}');
    writeFileSync(join(root, "lib/db/queries.ts"), "export const db = null;");
    symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
    const loader = register({
      namespace: "pg17-rollback",
      tsconfig: join(root, "tsconfig.json"),
    });
    try {
      const context = await loader.import(
        join(root, "lib/db/tenant-context.ts"),
        import.meta.url
      );
      const commander = await loader.import(
        join(root, "lib/agents/command-center.ts"),
        import.meta.url
      );
      return { ...context, ...commander };
    } finally {
      await loader.unregister();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export async function rehearseRollback(pg, release) {
  const { runWithCommanderDb, listApprovals, decideApproval } =
    await priorCommander(release);
  const migration = (path) =>
    sql.raw(git("show", `${release}:lib/db/migrations/${path}`));
  const cleanup = new Error("intentional Commander fixture rollback");
  const a = "10000000-0000-4000-8000-000000000001";
  const b = "20000000-0000-4000-8000-000000000002";

  await assert.rejects(
    drizzle(pg).transaction(async (tx) => {
      for (const path of [
        "0027_agent_command_center.sql",
        "pending/0028_agent_tenant_scope.sql",
        "pending/0030_agent_rls_policies.sql",
        "pending/0031_tenant_runtime_role.sql",
        "pending/0033_decision_audit_uniqueness.sql",
      ]) {
        await tx.execute(migration(path));
      }
      const [first, second] = await tx.execute(sql`
      INSERT INTO "AgentApproval" ("organizationId", reason)
      VALUES (${a}, 'fixture A'), (${b}, 'fixture B') RETURNING id`);
      await tx.execute(sql`CREATE ROLE zooka_platform NOLOGIN NOINHERIT`);
      const expand = migration("pending/0093_approval_alert_monitor.sql");
      await tx.execute(expand);
      await tx.execute(sql`INSERT INTO approval_alert_delivery VALUES
      ('agent_approvals_pending_24h', '2026-12-26T12:00:00Z')`);
      await tx.execute(expand);

      // Switch code with the new policy and cooldown still in place. Even with
      // the other workspace's ID and approval ID, tenant RLS must refuse access.
      await tx.execute(sql`SET LOCAL ROLE zooka_runtime`);
      await tx.execute(
        sql`SELECT set_config('app.organization_id', ${a}, true)`
      );
      await runWithCommanderDb(tx, async () => {
        const pending = await listApprovals(a, { status: "pending" });
        assert.deepEqual(
          pending.map((row) => row.id),
          [first.id]
        );
        assert.deepEqual(await listApprovals(b), []);
        const decision = {
          organizationId: a,
          approvalId: first.id,
          decision: "rejected",
          decidedBy: "synthetic-operator",
          reason: "isolated rollback rehearsal",
        };
        assert.equal(
          await decideApproval({
            ...decision,
            organizationId: b,
            approvalId: second.id,
          }),
          null
        );
        assert.equal((await decideApproval(decision))?.status, "rejected");
        assert.equal(await decideApproval(decision), null);
      });

      await tx.execute(sql`RESET ROLE`);
      const rows = await tx.execute(sql`
      SELECT "organizationId", status FROM "AgentApproval" ORDER BY "organizationId"`);
      assert.deepEqual(
        rows.map((r) => [r.organizationId, r.status]),
        [
          [a, "rejected"],
          [b, "pending"],
        ]
      );
      const audit = await tx.execute(
        sql`SELECT "approvalId", state FROM "AgentDecision"`
      );
      assert.deepEqual(
        audit.map((r) => [r.approvalId, r.state]),
        [[first.id, "APPROVAL_REJECTED"]]
      );
      const cooldown =
        await tx.execute(sql`SELECT alert_key FROM approval_alert_delivery
      WHERE next_attempt_at = '2026-12-26T12:00:00Z'`);
      assert.deepEqual(
        cooldown.map((r) => r.alert_key),
        ["agent_approvals_pending_24h"]
      );
      throw cleanup;
    }),
    (error) => error === cleanup
  );
}
