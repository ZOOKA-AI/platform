import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pg_trgm } from "./rehearsal-deps/node_modules/@electric-sql/pglite/dist/contrib/pg_trgm.js";
import { unaccent } from "./rehearsal-deps/node_modules/@electric-sql/pglite/dist/contrib/unaccent.js";
import { PGlite } from "./rehearsal-deps/node_modules/@electric-sql/pglite/dist/index.js";
import { vector } from "./rehearsal-deps/node_modules/@electric-sql/pglite-pgvector/dist/index.js";
import { rehearseRoles } from "./rehearse-roles.mjs";

const at = new URL(".", import.meta.url);
const read = (n) => readFileSync(new URL(n, at), "utf8");
const fixture = JSON.parse(read("rehearsal-fixture.json"));
const cat = { tables: fixture.tables, constraints: fixture.constraints };
const ddl = { columns: fixture.columns };
const extra = { row_counts: fixture.row_counts };
const plan = JSON.parse(read("alignment-plan.json"));
const q = (s) => `"${s.replaceAll('"', '""')}"`;
const sql = read("eu-preview-alignment.sql");
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
  console.log(JSON.stringify(checks.at(-1)));
  if (!ok) {
    throw new Error(name);
  }
}
const pg = await PGlite.create({ extensions: { vector, pg_trgm, unaccent } });
let phase = "baseline";
try {
  const version = (await pg.query("select version() as version")).rows[0]
    .version;
  const initialUser = (await pg.query("select session_user as name")).rows[0]
    .name;
  await pg.exec(
    "CREATE SCHEMA extensions; CREATE EXTENSION pg_trgm; CREATE EXTENSION unaccent;"
  );
  await pg.exec(read("eu-synthetic-baseline.sql"));
  await pg.exec(
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;"
  );
  check(
    "exact EU public table count restored",
    Number(
      (
        await pg.query(
          "select count(*) n from pg_tables where schemaname='public'"
        )
      ).rows[0].n
    ) === 67
  );
  const uid = "00000000-0000-4000-8000-000000000001";
  await pg.query("insert into auth.users(id) values ($1)", [uid]);
  const firstRows = new Map([["auth.users", { id: uid }]]);
  const wanted = extra.row_counts.filter((r) => r.n > 0);
  const requiredFk = (table) =>
    cat.constraints
      .filter((c) => c.table_name === table && c.type === "f")
      .map((c) => {
        const m = c.definition.match(
          /FOREIGN KEY \(([^)]+)\) REFERENCES (?:(\w+)\.)?("[^"]+"|\w+)\(([^)]+)\)/
        );
        if (!m) {
          throw new Error(`Unparsed foreign key ${c.name}`);
        }
        return {
          column: m[1].replaceAll('"', ""),
          parent:
            (m[2] && m[2] !== "public" ? `${m[2]}.` : "") +
            m[3].replaceAll('"', ""),
          parentCol: m[4].replaceAll('"', ""),
        };
      });
  const value = (c, i) => {
    const t = c.sql_type;
    if (t === "uuid") {
      return `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    }
    if (t === "uuid[]") {
      return "{}";
    }
    if (t.endsWith("[]")) {
      return "{}";
    }
    if (t.includes("timestamp")) {
      return "2026-12-07T00:00:00.000Z";
    }
    if (t === "date") {
      return "2026-12-07";
    }
    if (t === "boolean") {
      return true;
    }
    if (/int|numeric|real|float|double/.test(t)) {
      return 1;
    }
    if (t === "json" || t === "jsonb") {
      return "{}";
    }
    return `s${i}`;
  };
  let todo = [...wanted],
    serial = 1,
    loops = 0;
  while (todo.length && loops++ < 100) {
    const again = [];
    let progress = false;
    for (const t of todo) {
      const cols = ddl.columns.filter(
        (c) => c.table_name === t.table_name && c.not_null && !c.default_expr
      );
      const fks = requiredFk(t.table_name).filter((f) =>
        cols.some((c) => c.column_name === f.column)
      );
      if (fks.some((f) => !firstRows.has(f.parent))) {
        again.push(t);
        continue;
      }
      for (let i = 0; i < t.n; i++) {
        const params = cols.map((c) => {
          const f = fks.find((f) => f.column === c.column_name);
          return f ? firstRows.get(f.parent)[f.parentCol] : value(c, serial++);
        });
        const stmt = cols.length
          ? `insert into public.${q(t.table_name)} (${cols.map((c) => q(c.column_name)).join(",")}) values (${params.map((_, n) => `$${n + 1}`).join(",")}) returning *`
          : `insert into public.${q(t.table_name)} default values returning *`;
        const row = (await pg.query(stmt, params)).rows[0];
        if (!firstRows.has(t.table_name)) {
          firstRows.set(t.table_name, row);
        }
      }
      progress = true;
    }
    if (!progress) {
      throw new Error(
        `Unresolved seed dependencies ${again.map((t) => t.table_name)}`
      );
    }
    todo = again;
  }
  async function fingerprint() {
    const tables = {};
    for (const t of cat.tables.map((t) => t.name)) {
      tables[t] = (
        await pg.query(
          `select count(*)::int n, md5(coalesce(string_agg(to_jsonb(t)::text,'|' order by to_jsonb(t)::text),'')) digest from public.${q(t)} t`
        )
      ).rows[0];
    }
    const meta = (
      await pg.query(
        `select jsonb_build_object('columns',(select jsonb_agg(to_jsonb(c) order by table_name,ordinal_position) from information_schema.columns c where table_schema='public' and table_name=any($1)), 'constraints',(select jsonb_agg(jsonb_build_object('table',c.relname,'name',co.conname,'def',pg_get_constraintdef(co.oid)) order by c.relname,co.conname) from pg_constraint co join pg_class c on c.oid=co.conrelid where c.relnamespace='public'::regnamespace and c.relname=any($1)), 'policies',(select jsonb_agg(to_jsonb(p) order by tablename,policyname) from pg_policies p where schemaname='public' and tablename=any($1)), 'indexes',(select jsonb_agg(to_jsonb(i) order by tablename,indexname) from pg_indexes i where schemaname='public' and tablename=any($1))) as fingerprint`,
        [plan.preserved_legacy_tables]
      )
    ).rows[0].fingerprint;
    return { tables, metadata: JSON.stringify(meta) };
  }
  const before = await fingerprint();
  check(
    "legacy synthetic rows seeded",
    plan.preserved_legacy_tables.reduce((a, t) => a + before.tables[t].n, 0) ===
      67
  );
  check(
    "reference synthetic rows seeded",
    before.tables.integration_provider.n === 26
  );
  phase = "first apply";
  await pg.exec(sql);
  const after1 = await fingerprint();
  check(
    "first apply preserves all legacy rows and definitions",
    JSON.stringify(before) === JSON.stringify(after1)
  );
  check(
    "all SG application tables added alongside legacy",
    Number(
      (
        await pg.query(
          "select count(*) n from pg_tables where schemaname='public'"
        )
      ).rows[0].n
    ) === 133
  );
  phase = "second apply";
  await pg.exec(sql);
  const after2 = await fingerprint();
  check(
    "second apply is safe and preserves all legacy rows and definitions",
    JSON.stringify(before) === JSON.stringify(after2)
  );
  check(
    "runtime cannot own or create tables",
    (
      await pg.query(
        "select not has_schema_privilege('zooka_runtime','public','CREATE') and not exists(select 1 from pg_class where relnamespace='public'::regnamespace and relowner=to_regrole('zooka_runtime')) as ok"
      )
    ).rows[0].ok
  );
  check(
    "runtime denies bootstrap-only credentials",
    (
      await pg.query(
        "select not has_table_privilege('zooka_runtime','public.\"Account\"','SELECT') and not has_table_privilege('zooka_runtime','public.\"PasswordResetToken\"','SELECT') and not has_table_privilege('zooka_runtime','public.\"User\"','INSERT') as ok"
      )
    ).rows[0].ok
  );
  check(
    "runtime has no direct DELETE privilege on AgentExecution",
    (
      await pg.query(
        "select not has_table_privilege('zooka_runtime','public.\"AgentExecution\"','DELETE') as ok"
      )
    ).rows[0].ok
  );
  check(
    "runtime cannot read preserved legacy tables",
    (
      await pg.query(
        "select bool_and(not has_table_privilege('zooka_runtime', format('public.%I', t),'SELECT')) as ok from unnest($1::text[]) t",
        [plan.preserved_legacy_tables]
      )
    ).rows[0].ok
  );
  check(
    "no public API privileges added to app user tables",
    (
      await pg.query(
        "select not has_table_privilege('anon','public.\"User\"','SELECT') and not has_table_privilege('authenticated','public.\"Organization\"','SELECT') as ok"
      )
    ).rows[0].ok
  );
  check(
    "new sequences have no anon or authenticated privileges despite default ACLs",
    (
      await pg.query(
        "select bool_and(not has_sequence_privilege('anon',c.oid,'USAGE,SELECT,UPDATE') and not has_sequence_privilege('authenticated',c.oid,'USAGE,SELECT,UPDATE')) as ok from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='S'"
      )
    ).rows[0].ok
  );
  phase = "four role provisioning";
  await pg.exec(read("eu-preview-roles.sql"));
  await pg.exec(read("eu-preview-roles.sql"));
  check(
    "all four roles remain nonprivileged and non-inheriting",
    (
      await pg.query(
        "select count(*)=4 and bool_and(not rolsuper and not rolbypassrls and not rolcreatedb and not rolcreaterole and not rolinherit and rolcanlogin) as ok from pg_roles where rolname=any(array['zooka_primary','zooka_runtime','zooka_service','zooka_platform'])"
      )
    ).rows[0].ok
  );
  phase = "four role acceptance";
  await rehearseRoles(pg, check);
  const catalogVerification = (
    await pg.query(read("live-role-verification.sql"))
  ).rows[0].verification;
  check(
    "read-only live role verification query proves the expected catalog boundaries",
    catalogVerification.four_roles_safe &&
      catalogVerification.public_table_count === 133 &&
      catalogVerification.public_rls_enabled &&
      catalogVerification.legacy_row_count === 67 &&
      catalogVerification.provider_row_count === 26 &&
      catalogVerification.legacy_direct_access_violations.length === 0 &&
      catalogVerification.anon_authenticated_app_acl_violations.length === 0 &&
      catalogVerification.new_sequence_api_acl_violations.length === 0 &&
      catalogVerification.runtime_primary_bootstrap_denied &&
      catalogVerification.no_direct_execution_delete &&
      catalogVerification.platform_sensitive_access_denied
  );
  check(
    "platform role applies twice without extra data access",
    (
      await pg.query(
        "select not has_any_column_privilege('zooka_platform','public.\"User\"','SELECT,INSERT,UPDATE,REFERENCES') and not has_any_column_privilege('zooka_platform','public.\"WorkspaceSecret\"','SELECT,INSERT,UPDATE,REFERENCES') and not has_column_privilege('zooka_platform','public.\"AgentExecution\"','resultSummary','SELECT') as ok"
      )
    ).rows[0].ok
  );
  const platformDryRun = await pg.transaction(async (tx) => {
    await tx.exec("set local role zooka_platform");
    await tx.query("select pg_try_advisory_lock(8135713) as ok");
    await tx.query(
      `select id, "taskId", "organizationId", tool from "AgentExecution" where status='running' and "leaseExpiresAt" is not null and "leaseExpiresAt"<now() limit 50`
    );
    await tx.query(
      `select "organizationId",count(*)::int n from "AgentExecution" where status='running' group by 1`
    );
    await tx.query(
      `select id,"organizationId","createdAt",payload,title,instruction,"ownerAgentId" from "AgentTask" where status='pending' order by "createdAt" asc limit 20`
    );
    const {
      rows: [run],
    } = await tx.query(
      `insert into "SchedulerRun" (status) values ('running') returning id`
    );
    await tx.query(
      `update "SchedulerRun" set status='finished',"finishedAt"=now(),"claimedCount"=0,"succeededCount"=0,"failedCount"=0,"skippedCount"=0,"reclaimedCount"=0,detail='{}' where id=$1`,
      [run.id]
    );
    await tx.query(
      `update "SchedulerRun" set status='failed',"finishedAt"=now(),error='synthetic' where id=$1`,
      [run.id]
    );
    await tx.query("select pg_advisory_unlock(8135713)");
    return run.id;
  });
  check(
    "every platform scheduler SQL operation succeeds with column-scoped rights",
    Boolean(platformDryRun)
  );
  phase = "live rollback SQL rehearsal";
  await pg.exec(
    "create role rehearsal_manager login nosuperuser bypassrls createrole noinherit; grant usage on schema public to rehearsal_manager; grant all on all tables in schema public to rehearsal_manager; grant all on all sequences in schema public to rehearsal_manager; grant zooka_runtime to rehearsal_manager with admin true, set false, inherit false;"
  );
  const membershipBefore = JSON.stringify(
    (
      await pg.query(
        "select roleid,member,grantor,admin_option,inherit_option,set_option from pg_auth_members where member=to_regrole('rehearsal_manager') order by roleid,grantor"
      )
    ).rows
  );
  await pg.exec("set session authorization rehearsal_manager");
  try {
    await pg.exec(read("live-tenant-acceptance-rollback.sql"));
  } finally {
    await pg.exec(`set session authorization ${q(initialUser)}; reset role`);
  }
  const membershipAfter = JSON.stringify(
    (
      await pg.query(
        "select roleid,member,grantor,admin_option,inherit_option,set_option from pg_auth_members where member=to_regrole('rehearsal_manager') order by roleid,grantor"
      )
    ).rows
  );
  check(
    "temporary management SET permission reverts exactly after rollback",
    membershipBefore === membershipAfter
  );
  check(
    "live acceptance SQL passes and rolls back every synthetic account",
    (await pg.query('select count(*)::int n from "User"')).rows[0].n === 0
  );
  phase = "two-user isolation";
  const ua = "20000000-0000-4000-8000-000000000001",
    ub = "20000000-0000-4000-8000-000000000002";
  const oa = "30000000-0000-4000-8000-000000000001",
    ob = "30000000-0000-4000-8000-000000000002";
  await pg.query('insert into "User"(id,email) values ($1,$2),($3,$4)', [
    ua,
    "qa-a@example.invalid",
    ub,
    "qa-b@example.invalid",
  ]);
  await pg.query('insert into "Organization"(id,name) values ($1,$2),($3,$4)', [
    oa,
    "Synthetic A",
    ob,
    "Synthetic B",
  ]);
  await pg.query(
    'insert into "OrganizationMember"("organizationId","userId",role) values ($1,$2,$3),($4,$5,$3)',
    [oa, ua, "owner", ob, ub]
  );
  await pg.query(
    'insert into "Chat"("createdAt",title,"userId","organizationId") values(now(),$1,$2,$3),(now(),$4,$5,$6)',
    ["A", ua, oa, "B", ub, ob]
  );
  async function scoped(org, user, fn) {
    await pg.exec("begin; set local role zooka_runtime");
    try {
      await pg.query(
        "select set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),set_config('request.jwt.claim.sub',$2,true),set_config('request.jwt.claims',$3,true)",
        [org, user, JSON.stringify({ sub: user, role: "authenticated" })]
      );
      return await fn();
    } finally {
      await pg.exec("rollback");
    }
  }
  const a = await scoped(oa, ua, () =>
    pg.query('select title from "Chat" order by title')
  );
  const b = await scoped(ob, ub, () =>
    pg.query('select title from "Chat" order by title')
  );
  check(
    "two tenants each see only their own chat",
    JSON.stringify(a.rows) === '[{"title":"A"}]' &&
      JSON.stringify(b.rows) === '[{"title":"B"}]'
  );
  const forged = await scoped(ob, ua, () =>
    pg.query('select title from "Chat" where "organizationId"=$1', [ob])
  );
  check(
    "forged organization with nonmember identity cannot read foreign rows",
    forged.rows.length === 0
  );
  let denied = false;
  try {
    await scoped(oa, ua, () =>
      pg.query(
        'insert into "Chat"("createdAt",title,"userId","organizationId") values(now(),$1,$2,$3)',
        ["foreign", ua, ob]
      )
    );
  } catch (e) {
    denied = e.code === "42501";
  }
  check("foreign tenant chat insert denied", denied);
  const empty = await pg.transaction(async (tx) => {
    await tx.exec("set local role zooka_runtime");
    return tx.query('select count(*)::int n from "Chat"');
  });
  check("missing tenant context fails closed", empty.rows[0].n === 0);
  phase = "after synthetic writes reapply";
  await pg.exec(sql);
  check(
    "rerun after app rows preserves both accounts and chats",
    (
      await pg.query(
        'select (select count(*) from "User")=2 and (select count(*) from "Chat")=2 as ok'
      )
    ).rows[0].ok
  );
  const result = {
    ok: true,
    engine: version,
    alignmentSha256: createHash("sha256").update(sql).digest("hex"),
    rolesSha256: createHash("sha256")
      .update(read("eu-preview-roles.sql"))
      .digest("hex"),
    checks,
    limitations: [
      "Embedded PostgreSQL engine; no live network authentication or pooler proof.",
      "Supabase auth.uid/auth.jwt modelled by synthetic request claims, no auth secrets or user data copied.",
      "Role connection passwords and pooler wiring are separate provisioning.",
    ],
  };
  writeFileSync(
    new URL("rehearsal-result.json", at),
    `${JSON.stringify(result, null, 2)}\n`
  );
  console.log(
    JSON.stringify({
      ok: true,
      checks: checks.length,
      engine: version,
      alignmentSha256: result.alignmentSha256,
    })
  );
} catch (e) {
  console.error(
    JSON.stringify({
      ok: false,
      phase,
      message: e.message,
      code: e.code,
      position: e.position,
      detail: e.detail,
    })
  );
  process.exitCode = 1;
} finally {
  await pg.close();
}
