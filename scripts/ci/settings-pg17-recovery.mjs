// Rehearse the release with synthetic data only. No URL, file or key from a
// deployment is accepted. Three independent PG17 instances use private sockets
// and cannot reach the network. Never upload the archive or retain the key.
import { throws } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import postgres from "postgres";
import { candidateSha } from "../qa/settings-migrations-pg17/candidate.mjs";
import { applySettingsMigration } from "../release/settings-migration.mjs";

const release = candidateSha(
  process.env.GITHUB_WORKFLOW === "QA migration and reporter PG17"
    ? "recovery"
    : undefined
);
const restoreMs = {};
const dockerEnv = { PATH: process.env.PATH, HOME: process.env.HOME };

// docker-library/repo-info, postgres:17-bookworm
const image =
  "postgres@sha256:d37cf83f425854e3332fe14def56d7f1562ee512fe7b7888b9754e3b62d32a85";
const files = ["0091_password_factor.sql", "0092_account_profile.sql"];
const actors = [
  "10000000-0000-4000-8000-000000000001",
  "10000000-0000-4000-8000-000000000002",
];

function requireMatch(actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error("Unexpected recovery result or data mismatch");
  }
}

function docker(args, input, env = dockerEnv) {
  return execFileSync("docker", ["--context", "default", ...args], {
    env,
    input,
    timeout: args[0] === "pull" ? 180_000 : 60_000,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["pipe", "pipe", "inherit"],
  });
}

async function cluster(run) {
  const root = mkdtempSync(join(tmpdir(), "settings-rehearsal-"));
  const socket = join(root, "socket");
  mkdirSync(socket);
  let id;
  let sql;
  try {
    // The socket is inside the runner's 0700 temporary directory. The
    // detached database has no TCP listener or external network interface.
    id = docker(
      [
        "run",
        "--detach",
        "--rm",
        "--pull=never",
        "--network",
        "none",
        "--mount",
        `type=bind,src=${socket},dst=/var/run/postgresql`,
        "--env",
        "POSTGRES_PASSWORD",
        image,
        "-c",
        "listen_addresses=",
      ],
      undefined,
      {
        ...dockerEnv,
        POSTGRES_PASSWORD: randomBytes(32).toString("hex"),
      }
    )
      .toString()
      .trim();
    if (!/^[a-f0-9]{64}$/.test(id)) {
      throw new Error("Invalid local container identifier");
    }
    // The entrypoint starts a temporary server during initdb. Wait until the
    // final postmaster owns PID 1 before using the socket.
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (
        docker(["exec", id, "cat", "/proc/1/comm"]).toString().trim() ===
          "postgres" &&
        spawnSync(
          "docker",
          [
            "--context",
            "default",
            "exec",
            id,
            "pg_isready",
            "-q",
            "-U",
            "postgres",
          ],
          { env: dockerEnv, timeout: 5000 }
        ).status === 0
      ) {
        ready = true;
        break;
      }
      await delay(500);
    }
    if (!ready) {
      throw new Error("Isolated PostgreSQL did not become ready");
    }
    sql = postgres({
      host: socket,
      port: 5432,
      database: "postgres",
      user: "postgres",
      max: 1,
      connect_timeout: 5,
      ssl: false,
    });
    const [server] =
      await sql`SELECT current_setting('server_version_num')::int / 10000 AS major,
      inet_server_addr() IS NULL AS local_socket, current_setting('listen_addresses') AS tcp`;
    const isolated = { major: 17, local_socket: true, tcp: "" };
    requireMatch({ ...server }, isolated);
    // pg_dump does not transfer cluster roles. Recreate the restricted role
    // with no memberships before restoring any policy that references it.
    await sql`CREATE ROLE zooka_service LOGIN NOINHERIT`;
    await sql`CREATE ROLE zooka_app NOLOGIN`;
    await sql`CREATE ROLE zooka_runtime NOLOGIN`;
    await sql`CREATE ROLE anon NOLOGIN`;
    await sql`CREATE ROLE authenticated NOLOGIN`;
    await sql`CREATE ROLE engineer_ro NOLOGIN`;
    await sql`CREATE ROLE service_role NOLOGIN`;
    return await run({ id, sql });
  } finally {
    try {
      if (sql) {
        await sql.end({ timeout: 3 });
      }
    } finally {
      if (id && /^[a-f0-9]{64}$/.test(id)) {
        docker(["stop", "-t", "15", id]);
      }
      rmdirSync(socket);
      rmdirSync(root);
    }
  }
}

function archiveContext(stage, sha = release) {
  return Buffer.from(JSON.stringify(["settings-pg17", sha, stage]));
}

function archive(id, stage) {
  const raw = docker([
    "exec",
    id,
    "pg_dump",
    "-U",
    "postgres",
    "-Fc",
    "postgres",
  ]);
  requireMatch(raw.subarray(0, 5).toString(), "PGDMP");
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const box = createCipheriv("aes-256-gcm", key, iv);
  box.setAAD(archiveContext(stage));
  const encrypted = Buffer.concat([box.update(raw), box.final()]);
  raw.fill(0);
  return { key, iv, encrypted, tag: box.getAuthTag() };
}

function open({ key, iv, encrypted, tag }, context) {
  const box = createDecipheriv("aes-256-gcm", key, iv);
  box.setAAD(context);
  box.setAuthTag(tag);
  return Buffer.concat([box.update(encrypted), box.final()]);
}

function restore(id, saved, stage) {
  const start = performance.now();
  const context = archiveContext(stage);
  const damaged = Buffer.from(saved.tag);
  damaged[0] ^= 1;
  throws(() => open({ ...saved, tag: damaged }, context), /authenticate/);
  throws(
    () => open(saved, archiveContext(stage, "0".repeat(40))),
    /authenticate/
  );
  // Authenticate the entire archive before passing any bytes to PostgreSQL.
  const bytes = open(saved, context);
  try {
    docker(
      [
        "exec",
        "-i",
        id,
        "pg_restore",
        "-U",
        "postgres",
        "--single-transaction",
        "--exit-on-error",
        "-d",
        "postgres",
      ],
      bytes
    );
    restoreMs[stage] = Math.round(performance.now() - start);
  } finally {
    bytes.fill(0);
    saved.key.fill(0);
  }
}

async function migrate(sql, expected) {
  for (const file of files) {
    const path = `lib/db/migrations/pending/${file}`;
    const contents = readFileSync(path, "utf8");
    const result = await sql.begin((tx) =>
      applySettingsMigration(tx, path, contents)
    );
    requireMatch(result, expected);
  }
}

async function verify(sql) {
  const records = await sql`SELECT user_id, display_name, last_step::int AS step
    FROM account_profile JOIN account_password_factor USING (user_id) ORDER BY user_id`;
  requireMatch(
    Array.from(records, (row) => ({ ...row })),
    [
      { user_id: actors[0], display_name: "اختبار", step: 41 },
      { user_id: actors[1], display_name: "Test", step: 42 },
    ]
  );
  for (const actor of actors) {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE zooka_service`;
      await tx`SELECT set_config('zooka.settings_user', ${actor}, true)`;
      const profiles = await tx`SELECT user_id FROM account_profile`;
      const factors = await tx`SELECT user_id FROM account_password_factor`;
      requireMatch(
        Array.from(profiles, (row) => row.user_id),
        [actor]
      );
      requireMatch(
        Array.from(factors, (row) => row.user_id),
        [actor]
      );
    });
  }
}

const workspace = "30000000-0000-4000-8000-000000000003";
const connectorMigration = readFileSync(
  "lib/db/migrations/pending/0082_personal_integration_connections.sql",
  "utf8"
);

async function seedMembership(sql) {
  await sql`CREATE TABLE public."Organization" (id uuid PRIMARY KEY)`;
  await sql`CREATE TABLE public."OrganizationMember" (
    "organizationId" uuid NOT NULL, "userId" uuid NOT NULL,
    PRIMARY KEY ("organizationId", "userId"))`;
  await sql`INSERT INTO public."Organization" VALUES (${workspace})`;
  for (const actor of actors) {
    await sql`INSERT INTO public."OrganizationMember" VALUES (${workspace}, ${actor})`;
  }
  await sql.unsafe(
    readFileSync(
      "lib/db/migrations/pending/0062_policy_subject_membership.sql",
      "utf8"
    )
  );
}

function connectorPayload(actor) {
  return `synthetic-connector-${actor}`;
}

async function verifyPersonalConnections(sql) {
  const elevated = await sql`SELECT rolname FROM pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'engineer_ro', 'service_role')
      AND has_table_privilege(oid, 'public.personal_integration_connection',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')`;
  requireMatch(elevated.length, 0);
  const [total] =
    await sql`SELECT count(*)::int AS n FROM personal_integration_connection`;
  requireMatch(total.n, actors.length);
  for (const actor of actors) {
    // Derive the expected digest from the original fixture, never from restored rows.
    const expected = {
      organization_id: workspace,
      user_id: actor,
      provider_id: "fixture",
      source: "oauth",
      payload_sha256: createHash("sha256")
        .update(connectorPayload(actor))
        .digest("hex"),
    };
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE zooka_runtime`;
      await tx`SELECT set_config('app.organization_id', ${workspace}, true),
        set_config('app.user_id', ${actor}, true)`;
      // Neither a missing subject nor a different member can read the grant.
      for (const subject of ["", ...actors]) {
        await tx`SELECT set_config('request.jwt.claim.sub', ${subject}, true)`;
        const visible =
          await tx`SELECT organization_id, user_id, provider_id, source,
          encode(sha256(convert_to(encrypted_tokens, 'UTF8')), 'hex') AS payload_sha256
          FROM personal_integration_connection`;
        requireMatch(
          Array.from(visible, (row) => ({ ...row })),
          actor === subject ? [expected] : []
        );
      }
    });
  }
}

requireMatch(
  docker([
    "context",
    "inspect",
    "default",
    "--format",
    "{{.Endpoints.docker.Host}}",
  ])
    .toString()
    .trim(),
  "unix:///var/run/docker.sock"
);
docker(["pull", image]);
const before = await cluster(async ({ id, sql }) => {
  await sql`CREATE TABLE public."User" (id uuid PRIMARY KEY, password text)`;
  await sql`ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY`;
  await sql`CREATE POLICY service_read ON public."User" FOR SELECT TO zooka_service USING (true)`;
  await sql`GRANT SELECT (id, password) ON public."User" TO zooka_service`;
  await sql`INSERT INTO public."User" (id) VALUES (${actors[0]}), (${actors[1]})`;
  await seedMembership(sql);
  return archive(id, "before");
});

const after = await cluster(async ({ id, sql }) => {
  restore(id, before, "before");
  const users = await sql`SELECT id FROM public."User" ORDER BY id`;
  requireMatch(
    Array.from(users, (row) => row.id),
    actors
  );
  await sql`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role`;
  await sql.begin((tx) => tx.unsafe(connectorMigration));
  await sql`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM service_role`;
  for (const actor of actors) {
    await sql`INSERT INTO personal_integration_connection
      (organization_id, user_id, provider_id, source, encrypted_tokens)
      VALUES (${workspace}, ${actor}, 'fixture', 'oauth', ${connectorPayload(actor)})`;
  }
  await verifyPersonalConnections(sql);
  await sql`GRANT ALL ON TABLE public.personal_integration_connection TO service_role`;
  await sql.begin((tx) => tx.unsafe(connectorMigration));
  await verifyPersonalConnections(sql);
  await migrate(sql, "applied");
  await sql`INSERT INTO account_profile VALUES
    (${actors[0]}, 'اختبار', ''), (${actors[1]}, 'Test', '')`;
  await sql`INSERT INTO account_password_factor VALUES
    (${actors[0]}, 'fixture-a', 'test-only', 41), (${actors[1]}, 'fixture-b', 'test-only', 42)`;
  await migrate(sql, "verified");
  await verify(sql);
  return archive(id, "after");
});

await cluster(async ({ id, sql }) => {
  restore(id, after, "after");
  await verifyPersonalConnections(sql);
  await sql.begin((tx) => tx.unsafe(connectorMigration));
  await verifyPersonalConnections(sql);
  await migrate(sql, "verified");
  await verify(sql);
});
console.log(
  JSON.stringify({
    status: "PASS",
    release,
    engine: "PostgreSQL 17 disposable",
    restoreMs,
    verified:
      "authenticated restores, tamper and cross-SHA rejection, settings and personal connector replay, per-actor payload digests, grants and actor isolation",
  })
);
