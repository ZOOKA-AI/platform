import { ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const ref = "refs/heads/codex/zooka-v6-ci-only-20261225";
const image =
  "postgres@sha256:d37cf83f425854e3332fe14def56d7f1562ee512fe7b7888b9754e3b62d32a85";

function output(command, ...args) {
  return execFileSync(command, args, {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
    timeout: 10_000,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

// No CLI mode, ambient connection settings or caller-selected database.
export function requireHostedJob(env, argv) {
  const database = `scheduler_${env.GITHUB_RUN_ID}_${env.GITHUB_RUN_ATTEMPT}`;
  const url = `postgresql://ci:ci@127.0.0.1:5432/${database}`;
  ok(
    argv.length === 2 &&
      env.GITHUB_ACTIONS === "true" &&
      env.RUNNER_ENVIRONMENT === "github-hosted" &&
      env.GITHUB_REPOSITORY?.toLowerCase() === "zooka-ai/platform" &&
      env.GITHUB_EVENT_NAME === "push" &&
      env.GITHUB_REF === ref &&
      env.GITHUB_JOB === "automatic_cycles" &&
      env.GITHUB_WORKFLOW === "QA automatic scheduler cycles" &&
      env.GITHUB_WORKFLOW_REF ===
        `${env.GITHUB_REPOSITORY}/.github/workflows/qa-scheduler-cycles.yml@${ref}` &&
      /^[1-9]\d{0,19}$/.test(env.GITHUB_RUN_ID ?? "") &&
      /^[1-9]\d{0,9}$/.test(env.GITHUB_RUN_ATTEMPT ?? "") &&
      /^[0-9a-f]{64}$/.test(env.SCHEDULER_PG_CONTAINER ?? "") &&
      env.PAID_GENERATION_ENABLED === "false" &&
      env.DATABASE_URL === url &&
      !Object.keys(env).some((key) => key.startsWith("PG")) &&
      env.GITHUB_WORKSPACE &&
      realpathSync(env.GITHUB_WORKSPACE) === realpathSync(process.cwd()) &&
      /^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? "") &&
      env.GITHUB_SHA === output("git", "rev-parse", "--verify", "HEAD"),
    "Scheduler QA requires its dedicated disposable hosted push job"
  );
  return {
    database,
    url,
    head: env.GITHUB_SHA,
    id: env.SCHEDULER_PG_CONTAINER,
  };
}

// Bind the TCP listener to the job service by independently reading its
// cluster identifier over the container's own Unix socket, before any DDL.
export function serviceIdentity({ id, database }) {
  const docker = (...args) =>
    output("docker", "--host=unix:///var/run/docker.sock", ...args);
  const state = docker(
    "inspect",
    "--format",
    "{{.Config.Image}} {{.State.Running}} {{.RestartCount}}",
    id
  );
  ok(state === `${image} true 0`, "Unexpected PostgreSQL service");
  ok(docker("port", id, "5432/tcp") === "127.0.0.1:5432");
  const inside = (...args) => docker("exec", "-u", "postgres", id, ...args);
  ok(inside("stat", "-f", "-c", "%T", "/var/lib/postgresql/data") === "tmpfs");
  const systemId = inside(
    "psql",
    "-XAtw",
    "-h",
    "/var/run/postgresql",
    "-U",
    "ci",
    "-d",
    database,
    "-c",
    "select system_identifier::text from pg_control_system()"
  );
  ok(/^[1-9]\d{18}$/.test(systemId), "Invalid PostgreSQL system identifier");
  return systemId;
}

export async function verifyCluster(db, database, systemId) {
  // Include templates and non-public schemas. Never print the inventory
  // or identifier on a misdirected connection.
  const [meta] = await db`
    select current_database() = ${database} and current_user = 'ci'
      and session_user = 'ci' and current_setting('is_superuser') = 'on'
      and current_setting('server_version_num')::int / 10000 = 17
      and extract(timezone from now()) = 0
      and inet_server_addr() is not null and inet_server_port() = 5432
      and pg_postmaster_start_time() > now() - interval '15 minutes'
      and not exists (select from pg_database where datdba <> current_user::regrole)
      and not exists (select from pg_roles where rolname <> 'ci' and rolname !~ '^pg_')
      as identity_ok,
      (select system_identifier::text from pg_control_system()) as system_id,
      (select jsonb_object_agg(datname, datistemplate) from pg_database) as databases,
      not exists (select from pg_namespace where nspname !~ '^pg_'
        and nspname not in ('public', 'information_schema'))
      and not exists (select from pg_class where relnamespace = 'public'::regnamespace)
      and not exists (select from pg_proc where pronamespace = 'public'::regnamespace)
      as empty`;
  ok(
    meta.identity_ok === true && meta.system_id === systemId,
    "Unexpected scheduler PostgreSQL cluster"
  );
  ok(
    isDeepStrictEqual(meta.databases, {
      [database]: false,
      postgres: false,
      template0: true,
      template1: true,
    }),
    "Unexpected scheduler database inventory"
  );
  ok(meta.empty === true, "Scheduler fixture must be empty before migrations");
}
