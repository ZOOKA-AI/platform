import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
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
  const actor = "30000000-0000-4000-8000-000000000003";
  const other = "40000000-0000-4000-8000-000000000004";

  await rejects(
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
      await tx.execute(sql`CREATE TABLE public."OrganizationMember" (
        "organizationId" uuid NOT NULL, "userId" uuid NOT NULL,
        PRIMARY KEY ("organizationId", "userId")
      )`);
      await tx.execute(sql`INSERT INTO public."OrganizationMember"
        VALUES (${a}, ${actor}), (${b}, ${other})`);
      await tx.execute(migration("pending/0062_policy_subject_membership.sql"));
      const [first, second] = await tx.execute(sql`
      INSERT INTO "AgentApproval" ("organizationId", reason)
      VALUES (${a}, 'fixture A'), (${b}, 'fixture B') RETURNING id`);
      await tx.execute(sql`CREATE ROLE zooka_platform NOLOGIN NOINHERIT`);
      const expand = migration("pending/0093_approval_alert_monitor.sql");
      // A fresh 0062 leaves its SECURITY DEFINER callable by PUBLIC. Prove
      // 0093 refuses that state, then model the restricted helper grants in
      // docs/release/eu-preview-20261207/eu-preview-alignment.sql.
      await rejects(
        tx.transaction((probe) => probe.execute(expand)),
        ({ cause }) =>
          cause?.code === "P0001" &&
          cause.message === "approval_reporter_unreviewed_callable_routine"
      );
      await tx.execute(sql`REVOKE EXECUTE ON FUNCTION
        public.app_is_org_member(text), public.app_tenant_subject() FROM PUBLIC`);
      await tx.execute(sql`GRANT EXECUTE ON FUNCTION
        public.app_is_org_member(text), public.app_tenant_subject() TO zooka_runtime, zooka_app`);
      await tx.execute(expand);
      await tx.execute(sql`INSERT INTO approval_alert_delivery VALUES
      ('agent_approvals_pending_24h', '2026-12-26T12:00:00Z')`);
      await tx.execute(expand);

      // Match the prior tenant client's transaction-local authenticated claims.
      await tx.execute(sql`SET LOCAL ROLE zooka_runtime`);
      async function setContext(organizationId, userId, expectedMember) {
        await tx.execute(sql`SELECT
          set_config('app.organization_id', ${organizationId}, true),
          set_config('app.user_id', ${userId}, true),
          set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true),
          set_config('request.jwt.claim.sub', ${userId}, true)`);
        const [context] = await tx.execute(sql`SELECT
          current_setting('app.organization_id') AS org,
          public.app_tenant_subject() AS subject,
          public.app_is_org_member(current_setting('app.organization_id')) AS member`);
        strictEqual(context.org, organizationId);
        strictEqual(context.subject, userId);
        strictEqual(context.member, expectedMember);
      }
      await runWithCommanderDb(tx, async () => {
        await setContext(b, other, true);
        deepStrictEqual(
          (await listApprovals(b)).map((row) => row.id),
          [second.id]
        );
        await setContext(a, actor, true);
        const pending = await listApprovals(a, { status: "pending" });
        deepStrictEqual(
          pending.map((row) => row.id),
          [first.id]
        );
        deepStrictEqual(await listApprovals(b), []);
        const decision = {
          organizationId: a,
          approvalId: first.id,
          decision: "rejected",
          decidedBy: actor,
          reason: "isolated rollback rehearsal",
        };
        const foreign = {
          ...decision,
          organizationId: b,
          approvalId: second.id,
        };
        strictEqual(await decideApproval(foreign), null);

        // Both the session and the query now name B. Only membership can
        // prevent A's authenticated subject from reading or deciding B's row.
        await setContext(b, actor, false);
        deepStrictEqual(await listApprovals(b), []);
        strictEqual(await decideApproval(foreign), null);
        await rejects(
          tx.transaction((probe) =>
            probe.execute(sql`
            INSERT INTO "AgentDecision" ("organizationId", "approvalId", title, body)
            VALUES (${b}, ${second.id}, 'unauthorized', 'fixture')`)
          ),
          ({ cause }) =>
            cause?.code === "42501" &&
            cause.message ===
              'new row violates row-level security policy for table "AgentDecision"'
        );

        await setContext(a, actor, true);
        strictEqual((await decideApproval(decision))?.status, "rejected");
        strictEqual(await decideApproval(decision), null);
        strictEqual(
          await decideApproval({ ...decision, decision: "approved" }),
          null
        );
      });

      await tx.execute(sql`RESET ROLE`);
      const rows = await tx.execute(sql`
      SELECT "organizationId", status, "decidedBy", "decidedAt" IS NOT NULL AS decided
      FROM "AgentApproval" ORDER BY "organizationId"`);
      deepStrictEqual(
        rows.map((r) => [r.organizationId, r.status, r.decidedBy, r.decided]),
        [
          [a, "rejected", actor, true],
          [b, "pending", null, false],
        ]
      );
      const audit = await tx.execute(
        sql`SELECT "organizationId", "approvalId", state FROM "AgentDecision"`
      );
      deepStrictEqual(
        audit.map((r) => [r.organizationId, r.approvalId, r.state]),
        [[a, first.id, "APPROVAL_REJECTED"]]
      );
      const cooldown =
        await tx.execute(sql`SELECT alert_key FROM approval_alert_delivery
      WHERE next_attempt_at = '2026-12-26T12:00:00Z'`);
      deepStrictEqual(
        cooldown.map((r) => r.alert_key),
        ["agent_approvals_pending_24h"]
      );
      throw cleanup;
    }),
    (error) => error === cleanup
  );
}
