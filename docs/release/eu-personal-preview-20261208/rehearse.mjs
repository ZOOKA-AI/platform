import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import postgres from "postgres";

// No database URL is accepted. Every connection targets a new loopback-only
// server, with temporary generated SCRAM passwords and no Unix socket.
const here = new URL(".", import.meta.url);
writeFileSync(
  new URL("rehearsal-result.json", here),
  `${JSON.stringify({ ok: false, status: "initializing" }, null, 2)}\n`
);
const read = (name) => readFileSync(new URL(name, here), "utf8");
const catalog = JSON.parse(read("catalog-slice.json"));
const binaryDir = process.env.PREVIEW_PG_BIN;
if (!binaryDir) {
  throw new Error("Set PREVIEW_PG_BIN to PostgreSQL 17.12 binaries");
}
const binary = (name) => join(binaryDir, name);
const version = execFileSync(binary("postgres"), ["--version"], {
  encoding: "utf8",
}).trim();
if (!/PostgreSQL\) 17\.12$/.test(version)) {
  throw new Error("Rehearsal requires PostgreSQL 17.12");
}
execFileSync(
  process.execPath,
  [fileURLToPath(new URL("build-preview-sql.mjs", here))],
  { stdio: "pipe" }
);
const migration = read("eu-personal-preview.sql");
// A failed rerun must never leave a stale success artifact behind.
writeFileSync(
  new URL("rehearsal-result.json", here),
  `${JSON.stringify(
    {
      ok: false,
      status: "running",
      engine: version,
      sqlSha256: createHash("sha256").update(migration).digest("hex"),
    },
    null,
    2
  )}\n`
);
const quote = (s) => `"${s.replaceAll('"', '""')}"`;
const id = (family, n) =>
  `${family}00000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const org = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
];
const users = [id("800", 1), id("800", 2), id("800", 3)];
const personalTables = [
  ["AgentTask", "900"],
  ["AgentSchedule", "910"],
  ["AgentExecution", "930"],
  ["AgentApproval", "940"],
  ["AgentDecision", "950"],
  ["BrowserSession", "920"],
  ["BrowserEvent", "960"],
  ["BrowserEvidence", "970"],
];
const checks = [];
let phase = "initialization";
const check = (round, name, ok) => {
  const entry = { round, name, ok: Boolean(ok) };
  checks.push(entry);
  console.log(JSON.stringify(entry));
  if (!entry.ok) {
    throw new Error(name);
  }
};

async function scoped(
  client,
  organizationId,
  userId,
  work,
  claimRole = "authenticated"
) {
  return client.begin(async (tx) => {
    await tx`select set_config('app.organization_id',${organizationId ?? ""},true),
      set_config('app.user_id',${userId ?? ""},true),
      set_config('request.jwt.claim.sub',${userId ?? ""},true),
      set_config('request.jwt.claims',${JSON.stringify(userId ? { sub: userId, role: claimRole } : {})},true)`;
    return work(tx);
  });
}
async function denied(round, name, work) {
  let code;
  try {
    await work();
  } catch (error) {
    code = error.code;
  }
  check(round, name, code === "42501");
}

async function snapshot(admin) {
  const rows = {};
  for (const table of catalog.tables) {
    const projection = catalog.columns
      .filter((c) => c.table === table.name)
      .map((c) => quote(c.name))
      .join(",");
    const [row] = await admin.unsafe(
      `select count(*)::int as count,md5(coalesce(string_agg(to_jsonb(t)::text,'|' order by to_jsonb(t)::text),'')) as digest from (select ${projection} from public.${quote(table.name)}) t`
    );
    rows[table.name] = row;
  }
  const policies =
    await admin`select tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies where schemaname='public' order by tablename,policyname`;
  const originals = new Set(
    catalog.policies.map((p) => `${p.tablename}/${p.policyname}`)
  );
  return {
    rows,
    policies: policies.filter((p) =>
      originals.has(`${p.tablename}/${p.policyname}`)
    ),
  };
}

async function rehearsal(round) {
  const local = mkdtempSync(
    join(process.env.PREVIEW_REHEARSAL_PARENT ?? tmpdir(), "zooka-eu-personal-")
  );
  if (!/^[a-zA-Z0-9/._-]+$/.test(local)) {
    throw new Error("Rehearsal path must be shell-safe for pg_ctl options");
  }
  const data = join(local, "data");
  const port = await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const selected = probe.address().port;
      probe.close((error) => (error ? reject(error) : resolve(selected)));
    });
  });
  const credentials = new Map([["postgres", randomBytes(32).toString("hex")]]);
  const passwordFile = join(local, "init-password");
  writeFileSync(passwordFile, credentials.get("postgres"), { mode: 0o600 });
  const clients = [];
  let started = false;
  const connect = (username) => {
    const client = postgres({
      host: "127.0.0.1",
      port,
      database: "postgres",
      username,
      password: credentials.get(username),
      max: 1,
      prepare: false,
      onnotice() {
        // PostgreSQL notices do not change the rehearsal result.
      },
      connect_timeout: 5,
      idle_timeout: 2,
    });
    clients.push(client);
    return client;
  };
  try {
    phase = `round ${round}: fresh cluster`;
    execFileSync(
      binary("initdb"),
      [
        "-D",
        data,
        "--username=postgres",
        "--auth-local=reject",
        "--auth-host=scram-sha-256",
        `--pwfile=${passwordFile}`,
        "--no-locale",
        "--encoding=UTF8",
      ],
      { stdio: "pipe", timeout: 30_000 }
    );
    rmSync(passwordFile);
    try {
      execFileSync(
        binary("pg_ctl"),
        [
          "-D",
          data,
          "-l",
          join(local, "server.log"),
          "-o",
          `-k '' -h 127.0.0.1 -p ${port}`,
          "-w",
          "start",
        ],
        { stdio: "pipe", timeout: 30_000 }
      );
    } catch {
      // This brand-new cluster contains no application rows or credentials.
      throw new Error(
        "Private local PostgreSQL failed to start: " +
          readFileSync(join(local, "server.log"), "utf8").slice(-3000)
      );
    }
    started = true;
    const admin = connect("postgres");
    check(
      round,
      "fresh PG17.12 server; loopback-only SCRAM authentication",
      (
        await admin`select current_setting('server_version') like '17.12%' and current_setting('listen_addresses')='127.0.0.1' and current_setting('unix_socket_directories')='' and not exists(select 1 from pg_hba_file_rules where type like 'host%' and auth_method<>'scram-sha-256') as ok`
      )[0].ok
    );
    phase = `round ${round}: exact catalog slice`;
    await admin.unsafe(read("rehearsal-baseline.sql"));
    for (const role of [
      "zooka_runtime",
      "zooka_primary",
      "zooka_service",
      "zooka_platform",
    ]) {
      const generated = randomBytes(32).toString("hex");
      credentials.set(role, generated);
      // Values never enter a file, result artifact, or log. Hex needs no SQL escape.
      await admin.unsafe(`alter role ${quote(role)} password '${generated}'`);
    }
    check(
      round,
      "18-table catalog slice has the observed policies",
      (
        await admin`select count(*)::int as n from pg_policies where schemaname='public'`
      )[0].n === catalog.policies.length
    );

    // Real rows predate the migration; the complete old column projection is
    // fingerprinted, so an actor backfill or other alteration cannot hide here.
    const legacyUser = id("800", 90),
      legacyOrg = id("810", 90);
    await admin`insert into "User" (id,email) values (${legacyUser},'legacy-preservation@example.invalid')`;
    await admin`insert into "Organization" (id,name) values (${legacyOrg},'Synthetic legacy preservation')`;
    await admin`insert into "OrganizationMember" ("organizationId","userId",role) values (${legacyOrg},${legacyUser},'owner')`;
    await admin`insert into "AgentTask" (id,"organizationId",title,instruction,"createdBy",payload) values (${id("900", 90)},${legacyOrg},'Legacy external task','Preserve this instruction',${legacyUser},${JSON.stringify({ tool: "github_repo_inspect", actorUserId: legacyUser })}::json)`;
    await admin`insert into "AgentSchedule" (id,"organizationId",title,instruction,tool,"cronExpression","createdBy") values (${id("910", 90)},${legacyOrg},'Legacy external schedule','Preserve this schedule','github_repo_inspect','0 * * * *',${legacyUser})`;
    await admin`insert into "WorkspaceSecret" ("organizationId",name,"encryptedValue") values (${legacyOrg},'SYNTHETIC_LEGACY','synthetic-nonsecret-preservation-marker')`;
    await admin`insert into "BrowserSession" (id,"organizationId","ownerId") values (${id("920", 90)},${legacyOrg},'agent:legacy')`;
    await admin`insert into zooka_users(id,email,full_name) values (${id("850", 90)},'legacy-table@example.invalid','Synthetic legacy row')`;
    await admin`insert into zooka_wallets(user_id,currency) values (${id("850", 90)},'USD')`;
    const before = await snapshot(admin);
    phase = `round ${round}: first migration apply`;
    await admin.unsafe(migration);
    check(
      round,
      "first apply preserves every old row value and policy definition",
      isDeepStrictEqual(before, await snapshot(admin))
    );
    check(
      round,
      "legacy identity and reservation columns stay unassigned",
      (
        await admin`select
      (select "actorUserId" is null and "agentUsageReservationId" is null and "agentUsageReleaseRequested"=false from "AgentTask" where id=${id("900", 90)})
      and (select "actorUserId" is null from "AgentSchedule" where id=${id("910", 90)})
      and (select "lastModifiedBy" is null from "WorkspaceSecret" where "organizationId"=${legacyOrg}) as ok`
      )[0].ok
    );
    phase = `round ${round}: synthetic actors`;
    await admin.unsafe(read("rehearsal-seed.sql"));
    const populated = await snapshot(admin);
    const policiesBefore =
      await admin`select tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies order by tablename,policyname`;
    const tokensBefore =
      await admin`select count(*)::int as n,md5(string_agg(to_jsonb(p)::text,'|' order by connection_id)) as digest from personal_integration_connection p`;
    phase = `round ${round}: second migration apply`;
    await admin.unsafe(migration);
    check(
      round,
      "second apply preserves populated old columns and original policies",
      isDeepStrictEqual(populated, await snapshot(admin))
    );
    check(
      round,
      "second apply keeps all new policy definitions unchanged",
      isDeepStrictEqual(
        policiesBefore,
        await admin`select tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies order by tablename,policyname`
      )
    );
    check(
      round,
      "second apply preserves synthetic personal connections",
      isDeepStrictEqual(
        tokensBefore,
        await admin`select count(*)::int as n,md5(string_agg(to_jsonb(p)::text,'|' order by connection_id)) as digest from personal_integration_connection p`
      )
    );

    const runtime = connect("zooka_runtime");
    const primary = connect("zooka_primary");
    const service = connect("zooka_service");
    const platform = connect("zooka_platform");
    phase = `round ${round}: personal isolation`;
    for (const [index, user] of users.entries()) {
      const expectedOrg = index === 2 ? org[1] : org[0];
      await scoped(runtime, expectedOrg, user, async (tx) => {
        for (const [table, family] of personalTables) {
          const rows = await tx.unsafe(
            `select id from public.${quote(table)} where id=any($1::uuid[]) order by id`,
            [[1, 2, 3].map((n) => id(family, n))]
          );
          check(
            round,
            `runtime user ${index + 1}: ${table} owns exactly one personal row`,
            isDeepStrictEqual(
              rows.map((r) => r.id),
              [id(family, index + 1)]
            )
          );
        }
        const rows =
          await tx`select user_id from personal_integration_connection order by user_id`;
        check(
          round,
          `runtime user ${index + 1}: personal tokens belong only to caller`,
          isDeepStrictEqual(
            rows.map((r) => r.user_id),
            [user]
          )
        );
      });
    }
    await scoped(primary, org[0], users[0], async (tx) => {
      for (const [table, family] of personalTables) {
        const rows = await tx.unsafe(
          `select id from public.${quote(table)} where id=any($1::uuid[]) order by id`,
          [[1, 2, 3].map((n) => id(family, n))]
        );
        check(
          round,
          `primary retains actor isolation on ${table}`,
          isDeepStrictEqual(
            rows.map((r) => r.id),
            [id(family, 1)]
          )
        );
      }
    });
    await denied(
      round,
      "primary has no new personal credential grant",
      () =>
        primary`select encrypted_tokens from personal_integration_connection`
    );
    phase = `round ${round}: primary active organization regression`;
    await scoped(primary, null, null, async (tx) =>
      check(
        round,
        "primary without organization cannot read actorless internal tasks or schedules",
        (
          await tx`select not exists(select 1 from "AgentTask") and not exists(select 1 from "AgentSchedule") as ok`
        )[0].ok
      )
    );
    await admin`insert into "OrganizationMember" ("organizationId","userId",role) values (${org[1]},${users[0]},'member')`;
    await admin`insert into "AgentSchedule" (id,"organizationId",title,instruction,tool,"cronExpression","actorUserId") values (${id("910", 7)},${org[1]},'Dual membership schedule','Synthetic','github_repo_inspect','0 * * * *',${users[0]})`;
    await admin`insert into "AgentTask" (id,"organizationId",title,instruction,"actorUserId",payload) values (${id("900", 7)},${org[1]},'Dual membership task','Synthetic',${users[0]},'{"tool":"github_repo_inspect"}')`;
    await admin`insert into "AgentExecution" (id,"taskId","organizationId","agentId",tool,status) values (${id("930", 7)},${id("900", 7)},${org[1]},${id("880", 2)},'github_repo_inspect','succeeded')`;
    await admin`insert into "AgentApproval" (id,"taskId","organizationId","requestedBy",reason) values (${id("940", 7)},${id("900", 7)},${org[1]},${id("880", 2)},'Synthetic')`;
    await admin`insert into "AgentDecision" (id,"taskId","organizationId","agentId",title,body,"approvalId") values (${id("950", 7)},${id("900", 7)},${org[1]},${id("880", 2)},'Synthetic','Synthetic',${id("940", 7)})`;
    await admin`insert into "BrowserSession" (id,"organizationId","ownerId","taskId") values (${id("920", 7)},${org[1]},${users[0]},${id("900", 7)})`;
    await admin`insert into "BrowserEvent" (id,"organizationId","sessionId",seq,kind) values (${id("960", 7)},${org[1]},${id("920", 7)},1,'synthetic')`;
    await admin`insert into "BrowserEvidence" (id,"organizationId","sessionId",label,path) values (${id("970", 7)},${org[1]},${id("920", 7)},'Synthetic','synthetic/dual.png')`;
    for (const [activeOrg, actor, label] of [
      [org[0], users[0], "dual-member active org"],
      [null, users[0], "missing org with actor"],
    ]) {
      await scoped(primary, activeOrg, actor, async (tx) => {
        for (const [table, family] of personalTables) {
          const rows = await tx.unsafe(
            `select id from public.${quote(table)} where id=any($1::uuid[]) order by id`,
            [[id(family, 1), id(family, 7)]]
          );
          check(
            round,
            `primary ${label}: ${table} respects tenant context`,
            isDeepStrictEqual(
              rows.map((r) => r.id),
              activeOrg ? [id(family, 1)] : []
            )
          );
        }
      });
    }
    await scoped(primary, org[0], null, async (tx) =>
      check(
        round,
        "primary org without actor sees internal allowlist only",
        (
          await tx`select id from "AgentTask" where id=any(${[1, 2, 4, 5].map((n) => id("900", n))}::uuid[]) order by id`
        )
          .map((r) => r.id)
          .join(",") === id("900", 4)
      )
    );
    await denied(
      round,
      "primary cannot insert into another active-user organization",
      () =>
        scoped(
          primary,
          org[0],
          users[0],
          (tx) =>
            tx`insert into "AgentTask" ("organizationId",title,instruction,"actorUserId",payload) values (${org[1]},'Forbidden','Forbidden',${users[0]},'{"tool":"github_repo_inspect"}')`
        )
    );
    await denied(
      round,
      "primary cannot move own schedule to another organization",
      () =>
        scoped(
          primary,
          org[0],
          users[0],
          (tx) =>
            tx`update "AgentSchedule" set "organizationId"=${org[1]} where id=${id("910", 1)}`
        )
    );
    await denied(
      round,
      "primary cannot insert internal task without organization context",
      () =>
        primary`insert into "AgentTask" ("organizationId",title,instruction,payload) values (${org[0]},'Forbidden','Forbidden','{"tool":"workspace_readiness_inspect"}')`
    );
    await scoped(primary, org[0], users[0], async (tx) => {
      check(
        round,
        "primary foreign schedule update is invisible",
        (
          await tx`update "AgentSchedule" set title=title where id=${id("910", 7)} returning id`
        ).length === 0
      );
      check(
        round,
        "primary own schedule update remains usable",
        (
          await tx`update "AgentSchedule" set title=title where id=${id("910", 1)} returning id`
        ).length === 1
      );
      check(
        round,
        "primary own task insert with authenticated context remains usable",
        (
          await tx`insert into "AgentTask" (id,"organizationId",title,instruction,"actorUserId",payload) values (${id("900", 99)},${org[0]},'Synthetic insert','Synthetic',${users[0]},'{"tool":"github_repo_inspect"}') returning id`
        ).length === 1
      );
    });
    await admin`delete from "AgentTask" where id=${id("900", 99)}`;
    for (const [table, family] of [
      ["AgentDecision", "950"],
      ["BrowserEvent", "960"],
      ["BrowserEvidence", "970"],
      ["BrowserSession", "920"],
      ["AgentExecution", "930"],
      ["AgentApproval", "940"],
      ["AgentTask", "900"],
      ["AgentSchedule", "910"],
    ]) {
      await admin.unsafe(`delete from public.${quote(table)} where id=$1`, [
        id(family, 7),
      ]);
    }
    await admin`delete from "OrganizationMember" where "organizationId"=${org[1]} and "userId"=${users[0]}`;
    await scoped(runtime, org[0], null, async (tx) => {
      const tasks =
        await tx`select id from "AgentTask" where id=any(${[1, 2, 3, 4, 5].map((n) => id("900", n))}::uuid[]) order by id`;
      check(
        round,
        "actorless internal task remains allowed; personal and ambiguous external tasks fail closed",
        isDeepStrictEqual(
          tasks.map((r) => r.id),
          [id("900", 4)]
        )
      );
      const schedules =
        await tx`select id from "AgentSchedule" where id=any(${[1, 2, 3, 4, 5].map((n) => id("910", n))}::uuid[]) order by id`;
      check(
        round,
        "actorless internal schedule remains allowed; ambiguous external schedule fails closed",
        isDeepStrictEqual(
          schedules.map((r) => r.id),
          [id("910", 4)]
        )
      );
      check(
        round,
        "missing actor exposes no browser session or personal token",
        (
          await tx`select not exists(select 1 from "BrowserSession") and not exists(select 1 from personal_integration_connection) as ok`
        )[0].ok
      );
    });
    await scoped(runtime, null, null, async (tx) =>
      check(
        round,
        "missing tenant context exposes no tasks",
        (await tx`select not exists(select 1 from "AgentTask") as ok`)[0].ok
      )
    );
    await scoped(runtime, org[1], users[0], async (tx) =>
      check(
        round,
        "forged foreign organization is denied",
        (
          await tx`select not exists(select 1 from "AgentTask") and not exists(select 1 from personal_integration_connection) as ok`
        )[0].ok
      )
    );
    await scoped(
      runtime,
      org[0],
      users[0],
      async (tx) =>
        check(
          round,
          "JWT service role field cannot impersonate the DB service role",
          (
            await tx`select current_user='zooka_runtime' and not exists(select 1 from "AgentTask" where id=${id("900", 2)}) as ok`
          )[0].ok
        ),
      "zooka_service"
    );
    await scoped(runtime, org[0], users[0], async (tx) => {
      check(
        round,
        "workspace owner cannot adopt a legacy browser session",
        (
          await tx`update "BrowserSession" set "ownerId"=${users[0]} where id=${id("920", 4)} returning id`
        ).length === 0
      );
      check(
        round,
        "same-org private task cannot be updated by another user",
        (
          await tx`update "AgentTask" set title='forbidden' where id=${id("900", 2)} returning id`
        ).length === 0
      );
    });
    await denied(round, "task INSERT cannot impersonate same-org user B", () =>
      scoped(
        runtime,
        org[0],
        users[0],
        (tx) =>
          tx`insert into "AgentTask" ("organizationId",title,instruction,"actorUserId",payload) values (${org[0]},'forbidden','forbidden',${users[1]},'{"tool":"github_repo_inspect"}')`
      )
    );
    await denied(
      round,
      "task UPDATE cannot reassign persisted actor to user B",
      () =>
        scoped(
          runtime,
          org[0],
          users[0],
          (tx) =>
            tx`update "AgentTask" set "actorUserId"=${users[1]} where id=${id("900", 1)}`
        )
    );
    await denied(
      round,
      "personal connection INSERT cannot impersonate user B",
      () =>
        scoped(
          runtime,
          org[0],
          users[0],
          (tx) =>
            tx`insert into personal_integration_connection (organization_id,user_id,provider_id,source,encrypted_tokens) values (${org[0]},${users[1]},'forbidden','token','synthetic')`
        )
    );
    await denied(
      round,
      "browser owner cannot attach a session to another user task",
      () =>
        scoped(
          runtime,
          org[0],
          users[0],
          (tx) =>
            tx`insert into "BrowserSession" ("organizationId","ownerId","taskId") values (${org[0]},${users[0]},${id("900", 2)})`
        )
    );
    await denied(
      round,
      "browser owner cannot rewrite own ownerId to user B",
      () =>
        scoped(
          runtime,
          org[0],
          users[0],
          (tx) =>
            tx`update "BrowserSession" set "ownerId"=${users[1]} where id=${id("920", 1)}`
        )
    );

    phase = `round ${round}: documented server roles`;
    const dispatch =
      await service`select id,"organizationId","actorUserId","ownerAgentId" from "AgentTask" where id=any(${[1, 2, 3].map((n) => id("900", n))}::uuid[]) order by id`;
    check(
      round,
      "service dispatch can resolve all persisted actor metadata without user context",
      dispatch.length === 3 &&
        dispatch.every((r, i) => r.actorUserId === users[i])
    );
    check(
      round,
      "documented service browser reporting remains readable",
      (
        await service`select id from "BrowserSession" where id=any(${[1, 2, 3].map((n) => id("920", n))}::uuid[])`
      ).length === 3
    );
    await denied(
      round,
      "service has no new personal token access",
      () =>
        service`select encrypted_tokens from personal_integration_connection`
    );
    await denied(
      round,
      "service cannot mutate task queue",
      () =>
        service`update "AgentTask" set status='running' where id=${id("900", 1)}`
    );
    const lease =
      await platform`select e.id,e."taskId",e."organizationId",e.tool,t."actorUserId" from "AgentExecution" e join "AgentTask" t on t.id=e."taskId" and t."organizationId"=e."organizationId" where e.status='running' and e."leaseExpiresAt" is not null and e."leaseExpiresAt"<now() limit 50`;
    check(
      round,
      "platform expired-lease JOIN reads actor metadata",
      lease.length === 1 && lease[0].actorUserId === users[0]
    );
    const schedules =
      await platform`select id,"organizationId","actorUserId" from "AgentSchedule" where enabled=true and "nextRunAt"<=now() and ("actorUserId" is not null or tool in ('workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle','studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render','studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit')) order by "nextRunAt",id limit 50`;
    check(
      round,
      "platform due-schedule metadata includes actors and internal null actor only",
      isDeepStrictEqual(
        schedules.map((r) => r.id).sort(),
        [1, 2, 3, 4].map((n) => id("910", n))
      )
    );
    const queue =
      await platform`select id,"organizationId","createdAt","actorUserId","ownerAgentId" from "AgentTask" where status='pending' and ("actorUserId" is not null or payload->>'tool' in ('workspace_readiness_inspect','load_skill','project_document_create','daily_evolution_cycle','studio_asset_list','studio_image_edit','studio_background_remove','studio_video_render','studio_promo_video','studio_ai_generate','studio_narration','studio_audio_edit')) order by "createdAt",id limit 40`;
    check(
      round,
      "platform pending queue selects eligible actor identities",
      isDeepStrictEqual(
        queue.map((r) => r.id).sort(),
        [1, 2, 3, 4].map((n) => id("900", n))
      )
    );
    check(
      round,
      "platform running capacity query remains usable",
      (
        await platform`select "organizationId",count(*)::int as n from "AgentExecution" where status='running' group by 1`
      )[0].n === 1
    );
    check(
      round,
      "platform advisory lock and release use one session",
      await platform.reserve().then(async (connection) => {
        try {
          const [locked] =
            await connection`select pg_try_advisory_lock(8135713) as ok`;
          const [unlocked] =
            await connection`select pg_advisory_unlock(8135713) as ok`;
          return locked.ok && unlocked.ok;
        } finally {
          connection.release();
        }
      })
    );
    const [run] =
      await platform`insert into "SchedulerRun" (status) values ('running') returning id`;
    await platform`update "SchedulerRun" set status='finished',"finishedAt"=now(),"claimedCount"=0,"succeededCount"=0,"failedCount"=0,"skippedCount"=0,"reclaimedCount"=0,detail='{}' where id=${run.id}`;
    check(
      round,
      "platform SchedulerRun insert and outcome update retain column scope",
      Boolean(run.id)
    );
    for (const [name, sql] of [
      ["membership table", 'select "userId" from "OrganizationMember"'],
      [
        "personal tokens",
        "select encrypted_tokens from personal_integration_connection",
      ],
      ["workspace secrets", 'select "encryptedValue" from "WorkspaceSecret"'],
      ["execution results", 'select "resultSummary" from "AgentExecution"'],
      ["schedule instruction", 'select instruction from "AgentSchedule"'],
      ["browser evidence", 'select path from "BrowserEvidence"'],
      ["task queue writes", "update \"AgentTask\" set status='running'"],
      ["schedule writes", 'update "AgentSchedule" set enabled=false'],
    ]) {
      await denied(round, `platform cannot access ${name}`, () =>
        platform.unsafe(sql)
      );
    }

    // Use real LOGIN connections, not management SET ROLE: PostgreSQL decides
    // SET ROLE rights from session_user, which would otherwise make this vacuous.
    for (const [name, client] of [
      ["runtime", runtime],
      ["primary", primary],
    ]) {
      for (const target of ["zooka_service", "zooka_platform"]) {
        await denied(round, `${name} LOGIN cannot SET ROLE ${target}`, () =>
          client.unsafe(`set role ${quote(target)}`)
        );
      }
    }
    check(
      round,
      "all four application LOGIN roles remain nonprivileged with no memberships",
      (
        await admin`select count(*)=4 and bool_and(rolcanlogin and not rolsuper and not rolbypassrls and not rolcreatedb and not rolcreaterole and not rolinherit) and not exists(select 1 from pg_auth_members where member=any(array['zooka_runtime'::regrole,'zooka_primary'::regrole,'zooka_service'::regrole,'zooka_platform'::regrole])) as ok from pg_roles where rolname in ('zooka_runtime','zooka_primary','zooka_service','zooka_platform')`
      )[0].ok
    );

    phase = `round ${round}: fail-closed unknown role`;
    // A permissive policy is deliberately added locally so this proves the
    // PUBLIC restrictive guard, not merely absence of a matching grant/policy.
    await admin`create role preview_unexpected_reader login nosuperuser nobypassrls nocreatedb nocreaterole noinherit`;
    const generated = randomBytes(32).toString("hex");
    credentials.set("preview_unexpected_reader", generated);
    await admin.unsafe(
      `alter role preview_unexpected_reader password '${generated}'`
    );
    await admin`grant usage on schema public to preview_unexpected_reader`;
    for (const [table] of personalTables) {
      await admin.unsafe(
        `grant select on public.${quote(table)} to preview_unexpected_reader`
      );
      await admin.unsafe(
        `create policy rehearsal_unexpected_permissive on public.${quote(table)} for select to preview_unexpected_reader using (true)`
      );
    }
    const unexpected = connect("preview_unexpected_reader");
    for (const [table] of personalTables) {
      check(
        round,
        `unexpected granted reader remains denied on ${table}`,
        (
          await unexpected.unsafe(
            `select count(*)::int as n from public.${quote(table)}`
          )
        )[0].n === 0
      );
    }
    for (const [table] of personalTables) {
      await admin.unsafe(
        `drop policy rehearsal_unexpected_permissive on public.${quote(table)}`
      );
    }
    let preflightFailure;
    try {
      await admin.unsafe(migration);
    } catch (error) {
      preflightFailure = error;
    } finally {
      await admin`rollback`;
    }
    check(
      round,
      "unexpected table ACL drift makes preflight reject reapplication",
      preflightFailure?.code === "P0001" &&
        preflightFailure?.message.includes("ACLs drifted")
    );
    for (const [table] of personalTables) {
      await admin.unsafe(
        `revoke select on public.${quote(table)} from preview_unexpected_reader`
      );
    }
    await admin`alter policy "AgentTask_tenant_isolation" on "AgentTask" using (false)`;
    let policyFailure;
    try {
      await admin.unsafe(migration);
    } catch (error) {
      policyFailure = error;
    } finally {
      await admin`rollback`;
    }
    check(
      round,
      "original-policy drift independently makes preflight reject reapplication",
      policyFailure?.code === "P0001" &&
        policyFailure?.message.includes("original policies drifted")
    );
    const originalTaskPolicy = catalog.policies.find(
      (p) =>
        p.tablename === "AgentTask" &&
        p.policyname === "AgentTask_tenant_isolation"
    );
    await admin.unsafe(
      `alter policy "AgentTask_tenant_isolation" on "AgentTask" using (${originalTaskPolicy.qual}) with check (${originalTaskPolicy.with_check})`
    );

    phase = `round ${round}: membership revocation`;
    await admin`delete from "OrganizationMember" where "organizationId"=${org[0]} and "userId"=${users[1]}`;
    await scoped(runtime, org[0], users[1], async (tx) =>
      check(
        round,
        "removed same-org member loses tasks/browser/tokens immediately",
        (
          await tx`select not exists(select 1 from "AgentTask") and not exists(select 1 from "BrowserSession") and not exists(select 1 from personal_integration_connection) as ok`
        )[0].ok
      )
    );
    check(
      round,
      "removed member personal connection cascades, other connections remain",
      (
        await admin`select count(*)::int as n from personal_integration_connection`
      )[0].n === 2
    );
    await admin.unsafe(read("postflight.sql"));
    check(
      round,
      "final API revocations and platform privilege boundaries hold",
      true
    );
  } finally {
    await Promise.allSettled(
      clients.map((client) => client.end({ timeout: 3 }))
    );
    if (started) {
      execFileSync(binary("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], {
        stdio: "pipe",
        timeout: 30_000,
      });
    }
    rmSync(local, { recursive: true, force: true });
  }
}

try {
  await rehearsal(1);
  await rehearsal(2);
  const result = {
    ok: true,
    engine: version,
    projectRef: catalog.project_ref,
    freshClusters: 2,
    applicationsPerCluster: 2,
    checks,
    sqlSha256: createHash("sha256").update(migration).digest("hex"),
    catalogSha256: createHash("sha256")
      .update(read("catalog-slice.json"))
      .digest("hex"),
    limitations: [
      "18-table catalog slice, not the entire 133-table EU database or extension baseline.",
      "Synthetic auth.uid/auth.jwt and the UUID wrapper model local policy dependencies; no Supabase authentication or pooler proof.",
      "Real separate local role LOGINs; loopback-only TCP with generated temporary SCRAM passwords, no external connections.",
      "Existing service read scope and legacy platform task payload/title/instruction grants are preserved; service is not metadata-only.",
      "postgres/service_role retain existing BYPASSRLS behavior; this does not revoke a leaked server credential.",
      "Authenticated user GUCs must be populated by trusted server code; arbitrary holders of runtime credentials can set custom GUCs.",
      "Synthetic encrypted_tokens strings are inert fixtures, not a test of encryption or a live provider.",
      "No Supabase DDL, production access, customer rows, credential changes or network provider requests.",
    ],
  };
  writeFileSync(
    new URL("rehearsal-result.json", here),
    `${JSON.stringify(result, null, 2)}\n`
  );
  console.log(
    JSON.stringify({
      ok: true,
      checks: checks.length,
      freshClusters: 2,
      sqlSha256: result.sqlSha256,
    })
  );
} catch (error) {
  writeFileSync(
    new URL("rehearsal-result.json", here),
    `${JSON.stringify(
      {
        ok: false,
        engine: version,
        phase,
        code: error.code ?? null,
        message: error.message,
        checks,
        sqlSha256: createHash("sha256").update(migration).digest("hex"),
      },
      null,
      2
    )}\n`
  );
  console.error(
    JSON.stringify({
      ok: false,
      phase,
      code: error.code ?? null,
      message: error.message,
    })
  );
  process.exitCode = 1;
}
