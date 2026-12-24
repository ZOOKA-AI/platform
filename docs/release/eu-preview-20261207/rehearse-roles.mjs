export async function rehearseRoles(pg, check) {
  async function denied(name, sql, params = []) {
    await pg.exec("savepoint deny_probe");
    let code;
    try {
      await pg.query(sql, params);
    } catch (e) {
      code = e.code;
    }
    await pg.exec(
      "rollback to savepoint deny_probe; release savepoint deny_probe"
    );
    check(name, code === "42501");
  }
  await pg.exec("begin; set local role zooka_service");
  try {
    const {
      rows: [u],
    } = await pg.query(
      'insert into "User"(email,password) values ($1,$2) returning id',
      ["roles-test@example.invalid", "synthetic-hash"]
    );
    const {
      rows: [a],
    } = await pg.query(
      'insert into "Organization"(name) values ($1) returning id',
      ["Role A"]
    );
    const {
      rows: [b],
    } = await pg.query(
      'insert into "Organization"(name) values ($1) returning id',
      ["Role B"]
    );
    await pg.query(
      'insert into "OrganizationMember"("organizationId","userId",role) values ($1,$2,$3),($4,$2,$3) on conflict do nothing',
      [a.id, u.id, "owner", b.id]
    );
    await pg.query(
      'insert into "Subscription"("organizationId") values ($1) on conflict ("organizationId") do update set status=excluded.status returning id',
      [a.id]
    );
    const member = (
      await pg.query(
        'select count(*)::int n from "OrganizationMember" where "userId"=$1',
        [u.id]
      )
    ).rows[0].n;
    check(
      "service bootstrap creates user, two workspaces, memberships and subscription",
      member === 2
    );
    await pg.query(
      'insert into "EmailVerificationToken"("tokenHash","userId","expiresAt") values ($1,$2,now()+interval \'1 hour\')',
      ["v".repeat(64), u.id]
    );
    await pg.query(
      'update "EmailVerificationToken" set "usedAt"=now() where "tokenHash"=$1 and "usedAt" is null returning "userId"',
      ["v".repeat(64)]
    );
    await pg.query('update "User" set "emailVerifiedAt"=now() where id=$1', [
      u.id,
    ]);
    await pg.query(
      'insert into "PasswordResetToken"("tokenHash","userId","expiresAt") values ($1,$2,now()+interval \'1 hour\')',
      ["r".repeat(64), u.id]
    );
    const claim = await pg.query(
      'update "PasswordResetToken" set "usedAt"=now() where "tokenHash"=$1 and "usedAt" is null returning "userId"',
      ["r".repeat(64)]
    );
    await pg.query('update "User" set password=$1 where id=$2', [
      "synthetic-new-hash",
      u.id,
    ]);
    const repeat = await pg.query(
      'update "PasswordResetToken" set "usedAt"=now() where "tokenHash"=$1 and "usedAt" is null returning "userId"',
      ["r".repeat(64)]
    );
    check(
      "service verification/reset flow claims token exactly once",
      claim.rows.length === 1 && repeat.rows.length === 0
    );
    await pg.query(
      "insert into \"PhoneOtp\"(phone,code_hash,expires_at) values ($1,$2,now()+interval '5 min')",
      ["+00000000000", "o".repeat(64)]
    );
    await pg.query(
      'update "PhoneOtp" set attempts=attempts+1, consumed_at=now() where phone=$1',
      ["+00000000000"]
    );
    await pg.query(
      'insert into "GuestUsage"(key,count,"updatedAt") values ($1,1,now()) on conflict(key) do update set count="GuestUsage".count+1 returning count',
      ["synthetic-role-guest"]
    );
    await pg.query('delete from "GuestUsage" where key=$1', [
      "synthetic-role-guest",
    ]);
    check("service guest and phone authentication bookkeeping works", true);
    await pg.query(
      "insert into usage_counter(workspace_id,metric,period_start,used) values ($1,$2,current_date,1) on conflict(workspace_id,metric,period_start) do update set used=usage_counter.used+1",
      [a.id, "synthetic"]
    );
    await pg.query(
      "insert into usage_counter(workspace_id,metric,period_start,used) values ($1,$2,current_date,1) on conflict(workspace_id,metric,period_start) do update set used=usage_counter.used+1",
      [a.id, "synthetic"]
    );
    const audit = await pg.query(
      "insert into integration_audit(workspace_id,user_id,provider,action,detail) values ($1,$2,$3,$4,$5) returning id",
      [a.id, u.id, "synthetic", "role.test", "{}"]
    );
    check(
      "service connector quota upsert and append-only audit sequence work",
      audit.rows.length === 1 &&
        (
          await pg.query(
            "select used from usage_counter where workspace_id=$1",
            [a.id]
          )
        ).rows[0].used === 2
    );
    await pg.query(
      'insert into "WebhookRateBucket"(key,bucket,count,"expiresAt") values ($1,1,1,now()) on conflict(key,bucket) do update set count="WebhookRateBucket".count+1 returning count',
      ["synthetic"]
    );
    await pg.query('delete from "WebhookRateBucket" where key=$1', [
      "synthetic",
    ]);
    check(
      "service shared rate limiter DML works without DDL or ownership",
      true
    );
    await denied(
      "service cannot DELETE integration audit rows",
      "delete from integration_audit where id=$1",
      [audit.rows[0].id]
    );
    await denied(
      "service cannot DELETE execution audit rows",
      'delete from "AgentExecution"'
    );
    await denied(
      "service cannot read preserved legacy table",
      "select * from zooka_users"
    );
    await denied(
      "service cannot create public objects",
      "create table public.roles_probe(id int)"
    );

    await pg.exec("reset role");
    const {
      rows: [schedule],
    } = await pg.query(
      'insert into "AgentSchedule"("organizationId",title,instruction,"cronExpression","nextRunAt") values ($1,$2,$3,$4,now()) returning id',
      [a.id, "Synthetic schedule", "Read synthetic readiness", "0 * * * *"]
    );
    await pg.exec("set local role zooka_primary");
    check(
      "primary missing tenant context cannot see User or Chat",
      (
        await pg.query(
          'select (select count(*) from "User")=0 and (select count(*) from "Chat")=0 as ok'
        )
      ).rows[0].ok
    );
    await denied(
      "primary cannot insert bootstrap User",
      'insert into "User"(email) values ($1)',
      ["forbidden@example.invalid"]
    );
    await denied(
      "primary cannot read reset credentials",
      'select * from "PasswordResetToken"'
    );
    await denied(
      "primary cannot read preserved legacy table",
      "select * from zooka_users"
    );
    await pg.query(
      'insert into "BlogPost"(slug,title,body) values ($1,$2,$3) on conflict(slug) do update set title=excluded.title returning slug',
      ["synthetic-role-post", "Synthetic title", "Synthetic body"]
    );
    const {
      rows: [project],
    } = await pg.query(
      'insert into "Project"("organizationId","createdBy",name,subdomain) values ($1,$2,$3,$4) returning id',
      [a.id, u.id, "Synthetic project", "synthetic-role-project"]
    );
    await pg.query(
      'update "Project" set "customDomain"=$1,"updatedAt"=now() where id=$2 and "organizationId"=$3 returning id',
      ["example.invalid", project.id, a.id]
    );
    check(
      "primary standalone blog and project operations work",
      Boolean(project.id)
    );
    await pg.query(
      "insert into token_grants(organization_id,grant_key,plan,weighted) values ($1,$3,$4,1),($2,$3,$4,1)",
      [a.id, b.id, "same-synthetic-key", "pro"]
    );
    await pg.query(
      "insert into token_wallets(organization_id,plan,weighted_remaining) values ($1,$2,1) on conflict(organization_id) do update set weighted_remaining=excluded.weighted_remaining",
      [a.id, "pro"]
    );
    await pg.query(
      'insert into "CreditLedger"("organizationId",kind,credits,"idempotencyKey") values ($1,$2,1,$3)',
      [a.id, "topup", "synthetic-roles-credit"]
    );
    check(
      "primary wallet/credit operations and per-org grant-key uniqueness work",
      (
        await pg.query(
          "select count(*)::int n from token_grants where grant_key=$1",
          ["same-synthetic-key"]
        )
      ).rows[0].n === 2
    );
    const due = await pg.query(
      'select id from "AgentSchedule" where enabled and "nextRunAt"<=now()'
    );
    const task = await pg.query(
      'insert into "AgentTask"("organizationId",title,instruction,"scheduleId","scheduledFor") values($1,$2,$3,$4,now()) on conflict("scheduleId","scheduledFor") do nothing returning id',
      [a.id, "Synthetic task", "Inspect synthetic readiness", schedule.id]
    );
    await pg.query(
      'update "AgentSchedule" set "nextRunAt"=now()+interval \'1 hour\',"lastRunAt"=now(),"updatedAt"=now() where id=$1 returning id',
      [schedule.id]
    );
    check(
      "primary can materialize scheduled work before tenant selection",
      due.rows.length === 1 && task.rows.length === 1
    );
    await denied(
      "primary cannot DELETE purchased credit history",
      'delete from "CreditLedger"'
    );
  } finally {
    await pg.exec("rollback");
  }
  check(
    "role acceptance leaves no synthetic users or credit rows",
    (
      await pg.query(
        'select (select count(*) from "User")=0 and (select count(*) from "CreditLedger")=0 as ok'
      )
    ).rows[0].ok
  );
}
