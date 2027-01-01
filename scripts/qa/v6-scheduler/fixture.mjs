import {
  deepStrictEqual,
  match,
  rejects,
  strictEqual,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import {
  APPROVAL_POLICY_DIGEST,
  APPROVAL_SOURCE_OK,
  readVerifiedAggregate,
  reviewedApprovalDigest,
  verifyAggregateReader,
} from "../../../lib/db/approval-aggregate.mjs";
import tenant from "../../../lib/db/tenant.ts";
import tenantClient from "../../../lib/db/tenant-client.ts";
import { previewAggregateDraft } from "../approval-reporter/preview-aggregate-draft.mjs";
import {
  requireHostedJob,
  serviceIdentity,
  verifyCluster,
} from "./disposable.mjs";

const job = requireHostedJob(process.env, process.argv);
const systemId = serviceIdentity(job);
export const { head, url } = job;
export const db = postgres(url, {
  max: 1,
  connect_timeout: 5,
  onnotice: () => undefined,
});
// tsx initializes its local IPC socket first. Install the guard before product code.
export const nodeArgs = [
  "--require",
  "./scripts/selfhost/preload.cjs",
  "--import",
  "tsx",
  "--import",
  "./scripts/qa/v6-scheduler/db-only.cjs",
];

export async function prepare() {
  await verifyCluster(db, job.database, systemId);
  execFileSync(process.execPath, [...nodeArgs, "scripts/selfhost/migrate.ts"], {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: url,
      PAID_GENERATION_ENABLED: "false",
    },
    stdio: "inherit",
    timeout: 180_000,
  });

  const [policy] = await db`
    select exists (select from "_selfhost_migrations"
      where name='pending/0062_policy_subject_membership.sql') and
      exists (select from pg_policies where schemaname='public' and tablename='AgentTask'
        and cmd='ALL' and qual like '%app_is_org_member%'
        and with_check like '%app_is_org_member%') as guarded`;
  strictEqual(policy.guarded, true, "AgentTask must use migration 0062");

  // Legacy 0093 is deliberately incompatible with the restrictive 0083
  // policy. Keep that fail-closed behavior tested in a rolled-back transaction.
  const legacyAcl = readFileSync(
    "lib/db/migrations/pending/0093_approval_alert_monitor.sql",
    "utf8"
  );
  await rejects(
    db.begin(async (tx) => {
      await tx.unsafe(legacyAcl).simple();
    }),
    { code: "P0001", message: /approval_reporter_unverified_policy/ }
  );

  // Provision only this disposable synthetic QA catalog. No hosted catalog
  // is discovered, changed, or accepted automatically by the fixture.
  const digest = await db.begin(async (tx) => {
    await tx`create role zooka_platform noinherit`;
    await tx`create role zooka_service noinherit`;
    await tx`create role zooka_primary noinherit`;
    await tx`grant usage on schema public to zooka_platform, zooka_service, zooka_primary`;
    await tx`grant select on "AgentSchedule" to zooka_primary`;
    await tx`create policy primary_schedule_read on "AgentSchedule" for select to zooka_primary using (true)`;
    await tx`grant select (id,status,"startedAt",detail) on "SchedulerRun" to zooka_service`;
    await tx`create policy service_server_select on "SchedulerRun" for select to zooka_service using (true)`;
    // EU service_server_select is already documented for AgentTask. The
    // scheduler dispatch path needs only the four identity columns selected
    // by getTaskDispatchMetadata, not the hosted role's table-wide access.
    await tx`grant select (id,"organizationId","actorUserId","ownerAgentId")
      on "AgentTask" to zooka_service`;
    await tx`create policy service_server_select on "AgentTask" for select to zooka_service using (true)`;
    // Reviewed EU baseline (platform-role.sql), plus the exact compatibility SQL below.
    await tx`grant select (id,"organizationId","createdAt",payload,title,instruction,"ownerAgentId",status)
      on "AgentTask" to zooka_platform`;
    await tx`grant select (id,"taskId","organizationId",tool,status,"leaseExpiresAt") on "AgentExecution" to zooka_platform`;
    await tx`create policy scheduler_queue_read on "AgentTask" for select to zooka_platform using (true)`;
    await tx`create policy scheduler_queue_read on "AgentExecution" for select to zooka_platform using (true)`;
    await tx`grant select (id), insert (status),
      update (status,"finishedAt","claimedCount","succeededCount","failedCount","skippedCount","reclaimedCount",detail,error)
      on "SchedulerRun" to zooka_platform`;
    await tx`create policy scheduler_run_read on "SchedulerRun" for select to zooka_platform using (true)`;
    await tx`create policy scheduler_run_insert on "SchedulerRun" for insert to zooka_platform with check (status='running')`;
    await tx`create policy scheduler_run_update on "SchedulerRun" for update to zooka_platform
      using (true) with check (status in ('finished','idle','failed'))`;
    // Match the previously reviewed restricted QA model without changing
    // tenant predicates or replacing any existing permissive policy.
    const approvalPolicies = () => tx`
      select policyname, permissive, cmd, qual, with_check,
        to_jsonb(ARRAY(select unnest(roles)::text order by 1)) as roles
      from pg_policies where schemaname='public' and tablename='AgentApproval'
      order by policyname
    `;
    const before = await approvalPolicies();
    const personal = before.find(
      (p) => p.policyname === "personal_task_visibility"
    );
    strictEqual(before.filter((p) => p.permissive === "RESTRICTIVE").length, 1);
    strictEqual(personal?.permissive, "RESTRICTIVE");
    strictEqual(personal?.cmd, "ALL");
    deepStrictEqual(personal?.roles, ["public"]);
    strictEqual(typeof personal?.qual, "string");
    strictEqual(personal.qual, personal.with_check);
    match(personal.qual, /AgentTask/);
    match(personal.qual, /organizationId/);

    // Replay the independently reviewed EU compatibility catalog, not a
    // synthetic bypass. The source is pinned to the exact reviewed Git blob.
    const compatibility = readFileSync(
      "docs/release/eu-personal-preview-20261208/compatibility.sql",
      "utf8"
    ).replaceAll("\r\n", "\n");
    strictEqual(
      createHash("sha1")
        .update(`blob ${Buffer.byteLength(compatibility)}\0`)
        .update(compatibility)
        .digest("hex"),
      "2ea43975c9df279ab531a68f619c4ee5edee01a7",
      "EU compatibility source must match the independently reviewed blob"
    );
    const targetRoles = {
      "AgentTask.AgentTask_personal_actor": [
        "zooka_app",
        "zooka_primary",
        "zooka_runtime",
      ],
      "AgentSchedule.AgentSchedule_personal_actor": [
        "zooka_primary",
        "zooka_runtime",
      ],
      "AgentExecution.personal_task_visibility": [
        "zooka_primary",
        "zooka_runtime",
      ],
      "AgentApproval.personal_task_visibility": [
        "zooka_app",
        "zooka_primary",
        "zooka_runtime",
      ],
      "AgentDecision.personal_task_visibility": [
        "zooka_app",
        "zooka_primary",
        "zooka_runtime",
      ],
      "BrowserSession.BrowserSession_personal_owner": [
        "zooka_primary",
        "zooka_runtime",
      ],
      "BrowserEvent.BrowserEvent_personal_owner": [
        "zooka_primary",
        "zooka_runtime",
      ],
      "BrowserEvidence.BrowserEvidence_personal_owner": [
        "zooka_primary",
        "zooka_runtime",
      ],
    };
    const key = (p) => `${p.tablename}.${p.policyname}`;
    const policies = () => tx`
      select tablename,policyname,permissive,cmd,qual,with_check,
        to_jsonb(ARRAY(select unnest(roles)::text order by 1)) as roles
      from pg_policies where schemaname='public'
        and tablename in ('AgentTask','AgentSchedule','AgentExecution','AgentApproval',
          'AgentDecision','BrowserSession','BrowserEvent','BrowserEvidence','personal_integration_connection')
      order by tablename,policyname
    `;
    const baseline = await policies();
    for (const [name] of Object.entries(targetRoles)) {
      const p = baseline.find((p) => key(p) === name);
      strictEqual(p?.permissive, "RESTRICTIVE", name);
      strictEqual(p?.cmd, "ALL", name);
      deepStrictEqual(p?.roles, ["public"], name);
      strictEqual(typeof p?.qual, "string", name);
      strictEqual(typeof p?.with_check, "string", name);
    }
    strictEqual(
      baseline.some((p) => p.policyname.startsWith("preview_")),
      false,
      "Fresh disposable catalog cannot contain unreviewed preview policies"
    );
    await tx.unsafe(compatibility).simple();
    const compatible = await policies();
    const existingKeys = new Set(baseline.map(key));
    deepStrictEqual(
      compatible.filter((p) => existingKeys.has(key(p))),
      baseline.map((p) =>
        targetRoles[key(p)] ? { ...p, roles: targetRoles[key(p)] } : p
      ),
      "Compatibility must retain every existing predicate and only target reviewed roles"
    );
    strictEqual(
      compatible.filter((p) => !existingKeys.has(key(p))).length,
      12,
      "Exact compatibility must add nine PUBLIC boundaries, two primary contexts and one queue policy"
    );
    const expectedSelect = {
      AgentTask: [
        "id",
        "organizationId",
        "createdAt",
        "payload",
        "title",
        "instruction",
        "ownerAgentId",
        "status",
        "actorUserId",
      ],
      AgentSchedule: [
        "id",
        "organizationId",
        "actorUserId",
        "enabled",
        "nextRunAt",
        "tool",
      ],
      AgentExecution: [
        "id",
        "taskId",
        "organizationId",
        "tool",
        "status",
        "leaseExpiresAt",
      ],
      SchedulerRun: ["id"],
    };
    for (const [table, columns] of Object.entries(expectedSelect)) {
      const [acl] = await tx`
        select to_jsonb(ARRAY(select a.attname::text from pg_attribute a
          where a.attrelid=to_regclass(format('public.%I',${table}::text))
          and a.attnum>0 and not a.attisdropped
          and has_column_privilege('zooka_platform',a.attrelid,a.attnum,'SELECT')
          order by a.attname::text)) as selected,
          not has_table_privilege('zooka_platform',format('public.%I',${table}::text),'SELECT') as no_table_select,
          not has_any_column_privilege('zooka_platform',format('public.%I',${table}::text),'SELECT WITH GRANT OPTION') as no_grant_option
      `;
      deepStrictEqual(acl.selected, columns.slice().sort(), table);
      strictEqual(acl.no_table_select, true, table);
      strictEqual(acl.no_grant_option, true, table);
    }
    const [platformIsolation] = await tx`
      select not has_any_column_privilege('zooka_platform','public."OrganizationMember"','SELECT,INSERT,UPDATE,REFERENCES')
        and not has_function_privilege('zooka_platform','public.app_is_org_member(text)','EXECUTE')
        and not has_any_column_privilege('zooka_platform','public."AgentIdentity"','SELECT,INSERT,UPDATE,REFERENCES')
        and not has_any_column_privilege('zooka_platform','public."AgentApproval"','SELECT,INSERT,UPDATE,REFERENCES')
        and not has_any_column_privilege('zooka_platform','public."AgentDecision"','SELECT,INSERT,UPDATE,REFERENCES')
        and not has_column_privilege('zooka_platform','public."AgentExecution"','resultSummary','SELECT')
        and not exists (select from pg_auth_members where member='zooka_platform'::regrole)
        and not exists (select from pg_roles where rolname='zooka_platform' and rolbypassrls)
        and not has_any_column_privilege('zooka_platform','public."AgentTask"','INSERT,UPDATE,REFERENCES')
        and not has_any_column_privilege('zooka_platform','public."AgentSchedule"','INSERT,UPDATE,REFERENCES')
        and not has_table_privilege('zooka_platform','public."AgentTask"','DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        and not has_table_privilege('zooka_platform','public."AgentSchedule"','DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        as restricted
    `;
    strictEqual(
      platformIsolation.restricted,
      true,
      "Platform metadata role must not read membership, identity, approvals, results or mutate tasks/schedules"
    );
    const [dispatchAcl] = await tx`
      select to_jsonb(ARRAY(select a.attname::text from pg_attribute a
        where a.attrelid='public."AgentTask"'::regclass
        and a.attnum>0 and not a.attisdropped
        and has_column_privilege('zooka_service',a.attrelid,a.attnum,'SELECT')
        order by a.attname::text)) as selected,
        not has_table_privilege('zooka_service','public."AgentTask"','SELECT')
        and not has_any_column_privilege('zooka_service','public."AgentTask"','SELECT WITH GRANT OPTION')
        and not has_any_column_privilege('zooka_service','public."AgentTask"','INSERT,UPDATE,REFERENCES')
        and not has_table_privilege('zooka_service','public."AgentTask"','DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        and not exists (select from pg_auth_members where member='zooka_service'::regrole)
        and not exists (select from pg_roles where rolname='zooka_service' and rolbypassrls)
        as restricted
    `;
    deepStrictEqual(dispatchAcl.selected, [
      "actorUserId",
      "id",
      "organizationId",
      "ownerAgentId",
    ]);
    strictEqual(
      dispatchAcl.restricted,
      true,
      "Synthetic service dispatch may only read the four reviewed identity columns"
    );
    await tx`create policy existing_service on public."AgentApproval"
      for select to zooka_service using (true)`;
    await tx`grant select (id,"taskId","organizationId",status,"createdAt")
      on public."AgentApproval" to zooka_service`;

    const after = await approvalPolicies();
    const added = ["existing_service", "preview_personal_role_boundary"];
    deepStrictEqual(
      after.filter((p) => !added.includes(p.policyname)),
      before.map((p) =>
        p === personal
          ? { ...p, roles: ["zooka_app", "zooka_primary", "zooka_runtime"] }
          : p
      )
    );
    strictEqual(after.length, before.length + added.length);
    const [catalog] = await tx.unsafe(`
      select ${APPROVAL_SOURCE_OK} as source_ok,
        ${APPROVAL_POLICY_DIGEST} as digest,
        not has_column_privilege('zooka_service','public."AgentApproval"','reason','SELECT')
        and not has_table_privilege('zooka_service','public."AgentApproval"','SELECT')
        and not has_any_column_privilege('zooka_service','public."AgentApproval"','INSERT,UPDATE,REFERENCES')
        and not has_table_privilege('zooka_service','public."AgentApproval"','DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        as service_restricted`);
    strictEqual(
      catalog.source_ok,
      true,
      "Synthetic approved QA catalog must match the aggregate contract"
    );
    strictEqual(
      catalog.service_restricted,
      true,
      "Service must only have the five approved columns"
    );
    // Digest is generated exclusively by this guarded synthetic installer
    // after verifying the known source, never by a hosted/reporting login.
    const approvedDigest = reviewedApprovalDigest(catalog.digest);
    await tx.unsafe(previewAggregateDraft(approvedDigest)).simple();
    const [installed] = await tx.unsafe(
      `select ${APPROVAL_POLICY_DIGEST} as digest`
    );
    strictEqual(
      installed.digest,
      approvedDigest,
      "Aggregate installation must not modify approval policy or ACL"
    );
    return approvedDigest;
  });

  const roles = {};
  for (const role of [
    "zooka_primary",
    "zooka_platform",
    "zooka_runtime",
    "zooka_service",
    "zooka_approval_reporter",
  ]) {
    const password = randomUUID().replaceAll("-", "");
    match(password, /^[0-9a-f]{32}$/);
    console.log(`::add-mask::${password}`);
    await db.unsafe(`alter role ${role} login password '${password}'`);
    const address = new URL(url);
    address.username = role;
    address.password = password;
    roles[role] = address.href;
  }
  const restricted = await db`
    select rolname from pg_roles where rolname in ${db(Object.keys(roles))}
      and rolcanlogin and not (rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolinherit or rolreplication)
      and not has_any_column_privilege(rolname, '"CreditLedger"', 'SELECT,INSERT,UPDATE')
      and not has_any_column_privilege(rolname, '"InternalExecutionBudget"', 'SELECT,INSERT,UPDATE')`;
  strictEqual(
    restricted.length,
    Object.keys(roles).length,
    "All scheduler logins must be restricted"
  );
  const reporter = postgres(roles.zooka_approval_reporter, {
    max: 1,
    connect_timeout: 5,
  });
  try {
    strictEqual(await verifyAggregateReader(reporter, digest), true);
    strictEqual(
      await readVerifiedAggregate(reporter, digest),
      0,
      "Empty synthetic fixture must return zero, not null"
    );
    strictEqual(
      await readVerifiedAggregate(reporter, "0".repeat(64)),
      null,
      "Unreviewed digest must fail closed"
    );
    for (const statement of [
      'SELECT id FROM public."AgentApproval"',
      'SELECT reason FROM public."AgentApproval"',
      'SELECT * FROM public."AgentTask"',
      "UPDATE public.\"AgentApproval\" SET status='approved'",
      'DELETE FROM public."AgentApproval"',
      'INSERT INTO public."AgentApproval" DEFAULT VALUES',
      'TRUNCATE public."AgentApproval"',
      "SELECT * FROM public.approval_alert_delivery",
      "SET ROLE zooka_service",
    ]) {
      await rejects(reporter.unsafe(statement), { code: "42501" });
    }
  } finally {
    await reporter.end();
  }
  return {
    APPROVAL_REPORTER_POLICY_SHA256: digest,
    DATABASE_URL: roles.zooka_primary,
    POSTGRES_URL: roles.zooka_primary,
    DATABASE_URL_PLATFORM: roles.zooka_platform,
    DATABASE_URL_TENANT: roles.zooka_runtime,
    DATABASE_URL_SERVICE: roles.zooka_service,
    DATABASE_URL_APPROVAL_REPORTER: roles.zooka_approval_reporter,
    TENANT_RLS_ENABLED: "on",
  };
}

export async function seed(db) {
  const [initial] = await db`
    select (select count(*)::int from "AgentTask") as tasks,
           (select count(*)::int from "SchedulerRun") as runs,
           (select count(*)::int from "AgentExecution") as executions,
           (select count(*)::int from "AgentApproval") as approvals`;
  deepStrictEqual(
    { ...initial },
    { tasks: 0, runs: 0, executions: 0, approvals: 0 }
  );
  const sharedUser = randomUUID();
  await db`insert into "User" (id,email) values (${sharedUser},'qa-switch@zooka.test')`;
  const principals = [];
  for (const i of [0, 1]) {
    const user = randomUUID();
    const org = randomUUID();
    const agent = randomUUID();
    const task = randomUUID();
    const marker = `synthetic-skill-${randomUUID()}`;
    await db`insert into "User" (id,email) values (${user},${`qa-${i}@zooka.test`})`;
    await db`insert into "Organization" (id,name) values (${org},${`Synthetic QA workspace ${i}`})`;
    await db`insert into "OrganizationMember" ("organizationId","userId",role) values (${org},${user},'owner'), (${org},${sharedUser},'member')`;
    await db`insert into "WorkspaceSkill" ("organizationId",name,description,instructions)
      values (${org},'qa-scope','Synthetic',${marker})`;
    await db`insert into "AgentIdentity" (id,"organizationId",slug,"displayName",role,"keyHash","allowedTools",scopes)
      values (${agent},${org},${`qa-scheduler-${i}`},'Synthetic agent','worker',${randomUUID()},
        '["load_skill","studio_ai_generate","browser_task_run"]','["task:claim","task:report"]')`;
    await db`insert into "AgentTask" (id,"organizationId","ownerAgentId",title,instruction,status,"approvalRequired",payload,"createdAt")
      values (${task},${org},${agent},'Synthetic scoped read','Read the fixture','pending',false,
        '{"tool":"load_skill","name":"qa-scope"}',now()-make_interval(mins=>${2 - i}))`;
    principals.push({ user, org, agent, task, marker });
  }
  const holds = [];
  for (const [principal, tool, age] of [
    [principals[0], "load_skill", 25],
    [principals[0], "studio_ai_generate", 0],
    [principals[1], "browser_task_run", 0],
  ]) {
    const id = randomUUID();
    const payload =
      tool === "load_skill" ? { tool, name: "qa-scope" } : { tool };
    await db`insert into "AgentTask" (id,"organizationId","ownerAgentId",title,instruction,status,"approvalRequired",payload)
      values (${id},${principal.org},${principal.agent},'Synthetic hold','Requires approval','pending',true,${db.json(payload)})`;
    await db`insert into "AgentApproval" ("taskId","organizationId",reason,status,"createdAt")
      values (${id},${principal.org},${`QA hold ${tool}`},'pending',now()-make_interval(hours=>${age}))`;
    // Historical browser task deliberately has no verified actor. It must
    // remain stored and unclaimed, but is not a visible workspace task.
    holds.push({
      id,
      org: principal.org,
      tool,
      legacyActorless: tool === "browser_task_run",
    });
  }
  // Positive identity-bound browser control, separate from the three
  // physically persisted holds. Roll back so scheduler counts are unchanged.
  const owner = principals[1];
  const personalTask = randomUUID();
  const rollback = "rollback_personal_actor_fixture";
  await rejects(
    db.begin(async (tx) => {
      await tx`insert into "AgentTask" (id,"organizationId","ownerAgentId","actorUserId",title,instruction,status,"approvalRequired",payload)
      values (${personalTask},${owner.org},${owner.agent},${owner.user},'Actor-bound browser probe',
        'Synthetic personal visibility','pending',true,'{"tool":"browser_task_run"}')`;
      await tx`insert into "AgentApproval" ("taskId","organizationId",reason,status)
      values (${personalTask},${owner.org},'Synthetic actor-bound probe','pending')`;
      await tx`set local role zooka_platform`;
      const [metadata] = await tx`select id,"organizationId","actorUserId",
      row_security_active('"AgentTask"') as rls FROM "AgentTask" where id=${personalTask}`;
      deepStrictEqual(
        { ...metadata },
        {
          id: personalTask,
          organizationId: owner.org,
          actorUserId: owner.user,
          rls: true,
        },
        "Platform must discover identity metadata without a tenant membership grant"
      );
      await tx`set local role zooka_service`;
      const [dispatch] =
        await tx`select id,"organizationId","actorUserId","ownerAgentId"
      from "AgentTask" where id=${personalTask} and "organizationId"=${owner.org}
      and ("ownerAgentId" is null or "ownerAgentId"=${owner.agent}) limit 1`;
      deepStrictEqual(
        { ...dispatch },
        {
          id: personalTask,
          organizationId: owner.org,
          actorUserId: owner.user,
          ownerAgentId: owner.agent,
        },
        "Service must perform the exact actor/assignment metadata query before re-entering tenant scope"
      );
      const [serviceRls] =
        await tx`select row_security_active('"AgentTask"') as active`;
      strictEqual(serviceRls.active, true);
      const wrongWorkspace =
        await tx`select id,"organizationId","actorUserId","ownerAgentId"
      from "AgentTask" where id=${personalTask} and "organizationId"=${principals[0].org}
      and ("ownerAgentId" is null or "ownerAgentId"=${owner.agent}) limit 1`;
      const wrongAssignment =
        await tx`select id,"organizationId","actorUserId","ownerAgentId"
      from "AgentTask" where id=${personalTask} and "organizationId"=${owner.org}
      and ("ownerAgentId" is null or "ownerAgentId"=${principals[0].agent}) limit 1`;
      strictEqual(wrongWorkspace.length, 0);
      strictEqual(wrongAssignment.length, 0);
      await tx`set local role zooka_runtime`;
      await tx`select set_config('app.organization_id',${owner.org},true)`;
      for (const [viewer, expected] of [
        [owner.user, 1],
        [sharedUser, 0],
        [principals[0].user, 0],
      ]) {
        await tx`select set_config('app.user_id',${viewer},true)`;
        await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: viewer, role: "authenticated" })},true)`;
        await tx`select set_config('request.jwt.claim.sub',${viewer},true)`;
        const [result] = await tx`select current_user as role,
        app_tenant_subject() as subject,
        app_is_org_member(current_setting('app.organization_id')) as member,
        row_security_active('"AgentTask"') and row_security_active('"AgentApproval"') as forced_scope,
        (select count(*)::int from "AgentTask" where id=${personalTask}) as task_count,
        (select count(*)::int from "AgentApproval" where "taskId"=${personalTask}) as approval_count`;
        deepStrictEqual(
          { ...result },
          {
            role: "zooka_runtime",
            subject: viewer,
            member: viewer !== principals[0].user,
            forced_scope: true,
            task_count: expected,
            approval_count: expected,
          },
          "Actor-bound browser task and approval are visible only to their authorized actor"
        );
        if (expected === 0) {
          const denied =
            await tx`update "AgentTask" set title=title where id=${personalTask} returning id`;
          strictEqual(
            denied.length,
            0,
            "Peer cannot update another actor's browser task"
          );
        }
      }
      throw new Error(rollback);
    }),
    { message: rollback }
  );
  const [rolledBack] = await db`select
    not exists (select from "AgentTask" where id=${personalTask}) and
    not exists (select from "AgentApproval" where "taskId"=${personalTask}) as clean`;
  strictEqual(rolledBack.clean, true);
  console.log(
    "PERSONAL_ACTOR_VISIBILITY_PASSED",
    JSON.stringify({
      synthetic: true,
      owning_actor_task_and_approval: 1,
      same_workspace_peer_task_and_approval: 0,
      foreign_workspace_task_and_approval: 0,
      denied_peer_updates: 2,
      service_dispatch_metadata: true,
      wrong_workspace_dispatch_denied: true,
      wrong_assignment_dispatch_denied: true,
      rolled_back: true,
    })
  );
  return { principals, holds, sharedUser };
}

// Use the app's session resolver and transaction-local subject claims. A
// session can be denied by membership even when the org setting is forged.
export async function verifyIsolation(
  { principals, holds, sharedUser },
  completed
) {
  const runner = tenantClient.tenantRunner();
  const distinct = [];
  const switches = [];
  // Run A -> B -> A on the same tenant pool, with one unchanged subject.
  for (const [i, user] of [
    [0, principals[0].user],
    [1, principals[1].user],
    [0, sharedUser],
    [1, sharedUser],
    [0, sharedUser],
  ]) {
    const own = principals[i];
    const other = principals[1 - i];
    const context = tenant.resolveTenantContext({
      user: { id: user, organizationId: own.org },
    });
    deepStrictEqual(context, { userId: user, organizationId: own.org });
    const visible = await tenant.withTenantScope(
      runner,
      context,
      async (tx) => {
        const {
          rows: [identity],
        } = await tx.query(
          `
        select current_user as role, app_tenant_subject() as subject,
          row_security_active('"AgentTask"') as rls,
          app_is_org_member(current_setting('app.organization_id')) as member,
          app_is_org_member($1) as other_member`,
          [other.org]
        );
        deepStrictEqual(
          { ...identity },
          {
            role: "zooka_runtime",
            subject: user,
            rls: true,
            member: true,
            other_member: user === sharedUser,
          }
        );
        const { rows: memberships } = await tx.query(
          'select "userId","organizationId",role from "OrganizationMember"'
        );
        // 0047 permits the selected roster plus the subject's own
        // memberships. 0062 also requires membership in the current org.
        const expected = [
          { userId: own.user, organizationId: own.org, role: "owner" },
          { userId: sharedUser, organizationId: own.org, role: "member" },
        ];
        if (user === sharedUser) {
          expected.push({
            userId: user,
            organizationId: other.org,
            role: "member",
          });
        }
        const byMembership = (a, b) =>
          a.organizationId.localeCompare(b.organizationId) ||
          a.userId.localeCompare(b.userId);
        deepStrictEqual(
          [...memberships].sort(byMembership),
          expected.sort(byMembership)
        );
        const { rows: tasks } = await tx.query('select id from "AgentTask"');
        const ownHolds = holds
          .filter((h) => h.org === own.org && !h.legacyActorless)
          .map((h) => h.id);
        const hiddenHolds = holds.filter(
          (h) => h.org === own.org && h.legacyActorless
        );
        deepStrictEqual(
          tasks.map((t) => t.id).sort(),
          [own.task, ...ownHolds].sort()
        );
        const { rows: approvals } = await tx.query(
          'select "taskId" from "AgentApproval"'
        );
        deepStrictEqual(approvals.map((a) => a.taskId).sort(), ownHolds.sort());
        let deniedLegacyUpdates = 0;
        for (const hold of hiddenHolds) {
          strictEqual(
            tasks.some((task) => task.id === hold.id),
            false,
            "Actorless external task must remain invisible, even to an owning workspace user"
          );
          strictEqual(
            approvals.some((approval) => approval.taskId === hold.id),
            false,
            "Actorless external approval must follow linked-task RLS"
          );
          const { rows: hiddenUpdate } = await tx.query(
            'update "AgentTask" set title=title where id=$1 returning id',
            [hold.id]
          );
          strictEqual(
            hiddenUpdate.length,
            0,
            "Actorless external task must not permit workspace update"
          );
          deniedLegacyUpdates += 1;
        }
        const { rows: skills } = await tx.query(
          'select instructions from "WorkspaceSkill"'
        );
        deepStrictEqual([...skills], [{ instructions: own.marker }]);
        const { rows: executions } = await tx.query(
          'select "taskId" from "AgentExecution"'
        );
        deepStrictEqual(
          executions.map((e) => e.taskId),
          completed ? [own.task] : []
        );
        const { rows: allowed } = await tx.query(
          'update "AgentTask" set title=title where id=$1 returning id',
          [own.task]
        );
        deepStrictEqual([...allowed], [{ id: own.task }]);
        const { rows: changed } = await tx.query(
          'update "AgentTask" set title=title where id=$1 returning id',
          [other.task]
        );
        strictEqual(
          changed.length,
          0,
          "Cross-tenant UPDATE must match nothing"
        );
        return {
          role: identity.role,
          user_id: identity.subject,
          workspace_id: context.organizationId,
          other_workspace_id: other.org,
          own_update_rows: allowed.length,
          task_id: own.task,
          cross_read_rows: tasks.filter((t) => t.id === other.task).length,
          cross_update_rows: changed.length,
          legacy_actorless_task_approval_hidden: hiddenHolds.length,
          legacy_actorless_update_denied: deniedLegacyUpdates,
        };
      }
    );
    await rejects(
      tenant.withTenantScope(runner, context, (tx) =>
        tx.query('update "AgentTask" set "organizationId"=$1 where id=$2', [
          other.org,
          own.task,
        ])
      ),
      { code: "42501", message: /row-level security policy.*AgentTask/ },
      "WITH CHECK must reject moving a task to a foreign workspace"
    );
    await rejects(
      tenant.withTenantScope(runner, context, (tx) =>
        tx.query(
          `insert into "AgentTask" ("organizationId",title,instruction)
          values ($1,'Cross-workspace probe','Must be denied')`,
          [other.org]
        )
      ),
      { code: "42501", message: /row-level security policy.*AgentTask/ },
      "WITH CHECK must reject inserting into another workspace"
    );
    const evidence = { ...visible, move_denied: true, insert_denied: true };
    if (user === sharedUser) {
      switches.push(evidence);
      continue;
    }
    const mismatched = await tenant.withTenantScope(
      runner,
      { ...context, organizationId: other.org },
      async (tx) => {
        const { rows } = await tx.query('select id from "AgentTask"');
        strictEqual(
          rows.length,
          0,
          "A different workspace ID cannot confer membership"
        );
        return rows.length;
      }
    );
    distinct.push({ ...evidence, foreign_workspace_task_rows: mismatched });
  }
  return { distinct, switches };
}
