/**
 * Read-only network acceptance for the canonical EU Preview database.
 * Run in an explicitly selected Preview build after its private bindings are set.
 * Uses catalog reads and temporary advisory locks; never reads application rows.
 * Connection strings, passwords and raw driver errors must never enter the log.
 */
import { randomInt } from "node:crypto";
import postgres from "postgres";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";

const PROJECT = "bylfizytgayoefuyliix";
const POOLER = "aws-1-eu-west-1.pooler.supabase.com";
const channels = [
  { key: "DATABASE_URL", role: "zooka_primary", port: "6543" },
  { key: "DATABASE_URL_TENANT", role: "zooka_runtime", port: "6543" },
  { key: "DATABASE_URL_SERVICE", role: "zooka_service", port: "6543" },
  { key: "DATABASE_URL_PLATFORM", role: "zooka_platform", port: "5432" },
];

class ProbeError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function requireCondition(condition, code) {
  if (!condition) {
    throw new ProbeError(code);
  }
}

async function bounded(
  promise,
  code = "network_probe_timeout",
  milliseconds = 10_000
) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ProbeError(code)), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function validatedUrl(channel) {
  const raw = process.env[channel.key];
  requireCondition(Boolean(raw), "missing_preview_binding");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new ProbeError("invalid_preview_binding");
  }
  requireCondition(
    url.protocol === "postgresql:" &&
      url.hostname === POOLER &&
      url.port === channel.port &&
      url.username === `${channel.role}.${PROJECT}` &&
      Boolean(url.password) &&
      url.pathname === "/postgres" &&
      !url.hash &&
      url.searchParams.getAll("sslmode").length === 1 &&
      url.searchParams.get("sslmode") === "verify-full" &&
      [...url.searchParams.keys()].every((key) =>
        ["sslmode", "application_name"].includes(key)
      ) &&
      raw.split("@").length === 2,
    "unexpected_preview_binding"
  );
  return raw;
}

function clientFor(url, label) {
  return postgres(url, {
    ...postgresTlsOptions(url),
    max: 1,
    prepare: false,
    connect_timeout: 15,
    idle_timeout: 30,
    max_lifetime: 120,
    onnotice() {
      return undefined;
    },
    connection: { application_name: `zooka_release_530_${label}` },
  });
}

const clients = [];
let lockContext;
let phase = "configuration";
try {
  requireCondition(
    process.env.VERCEL_ENV === "preview",
    "preview_environment_required"
  );
  requireCondition(
    process.env.TENANT_RLS_ENABLED === "on",
    "tenant_enforcement_required"
  );
  requireCondition(
    process.env.PAID_GENERATION_ENABLED === "false",
    "paid_generation_must_remain_disabled"
  );
  requireCondition(
    process.env.POSTGRES_URL === process.env.DATABASE_URL,
    "primary_alias_mismatch"
  );
  // Validate every destination before any client is created.
  const urls = channels.map(validatedUrl);
  for (let i = 0; i < channels.length; i++) {
    clients.push(clientFor(urls[i], channels[i].role));
  }

  phase = "network_roles";
  const roleResults = [];
  for (let i = 0; i < channels.length; i++) {
    const [identity] = await bounded(clients[i]`
      SELECT current_user AS role, current_database() AS database,
        current_setting('server_version_num')::integer AS version,
        rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolinherit,
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
        (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')) AS public_tables
      FROM pg_roles WHERE rolname = current_user
    `);
    requireCondition(
      identity?.role === channels[i].role && identity.database === "postgres",
      "network_identity_mismatch"
    );
    requireCondition(
      identity.version >= 170_000 && identity.version < 180_000,
      "unexpected_database_version"
    );
    requireCondition(
      identity.public_tables === 133,
      "unexpected_preview_schema"
    );
    requireCondition(
      !identity.rolsuper &&
        !identity.rolbypassrls &&
        !identity.rolcreatedb &&
        !identity.rolcreaterole &&
        !identity.rolinherit &&
        !identity.can_create_public,
      "unsafe_application_role"
    );
    roleResults.push({
      role: identity.role,
      authenticated: true,
      restricted: true,
      publicTables: identity.public_tables,
    });
  }

  phase = "session_lock";
  const session = clients[3];
  const peer = clientFor(urls[3], "platform_peer");
  clients.push(peer);
  const lockA = randomInt(0, 2_147_483_647);
  const lockB = randomInt(0, 2_147_483_647);
  lockContext = { session, peer, lockA, lockB };
  const [first] = await bounded(
    session`SELECT pg_backend_pid() AS pid, pg_try_advisory_lock(${lockA}, ${lockB}) AS acquired`
  );
  requireCondition(first.acquired, "session_lock_unavailable");
  const [contender] = await bounded(
    peer`SELECT pg_try_advisory_lock(${lockA}, ${lockB}) AS acquired`
  );
  requireCondition(!contender.acquired, "session_lock_not_exclusive");
  const [released] = await bounded(
    session`SELECT pg_backend_pid() AS pid, pg_advisory_unlock(${lockA}, ${lockB}) AS released`
  );
  requireCondition(
    released.pid === first.pid && released.released,
    "session_lock_not_retained"
  );
  const [afterRelease] = await bounded(
    peer`SELECT pg_try_advisory_lock(${lockA}, ${lockB}) AS acquired`
  );
  requireCondition(afterRelease.acquired, "session_lock_not_released");
  const [peerRelease] = await bounded(
    peer`SELECT pg_advisory_unlock(${lockA}, ${lockB}) AS released`
  );
  requireCondition(peerRelease.released, "peer_session_lock_not_released");
  lockContext = undefined;

  console.log(
    JSON.stringify({
      event: "preview_database_network_acceptance",
      result: "passed",
      project: PROJECT,
      primaryAliasMatches: true,
      roles: roleResults,
      sessionLock: { exclusive: true, sameBackend: true, released: true },
      applicationRowsReadOrWritten: false,
    })
  );
} catch (error) {
  const code =
    typeof error?.code === "string" && /^[a-zA-Z0-9_]{1,80}$/.test(error.code)
      ? error.code
      : "probe_failed";
  console.error(
    JSON.stringify({
      event: "preview_database_network_acceptance",
      result: "failed",
      phase,
      code,
    })
  );
  process.exitCode = 1;
} finally {
  // Supavisor may retain the backend after a client disconnects. On an error,
  // explicitly release this probe's key on both sessions before closing them.
  // A timed-out acquisition might have reached the server, so do not infer
  // that a rejected client promise means no lock was acquired.
  if (lockContext) {
    const { session, peer, lockA, lockB } = lockContext;
    const cleanup = await Promise.allSettled(
      [session, peer].map((client) =>
        bounded(
          client`SELECT pg_advisory_unlock(${lockA}, ${lockB})`,
          "lock_cleanup_timeout",
          5000
        )
      )
    );
    if (cleanup.some((result) => result.status === "rejected")) {
      console.error(
        JSON.stringify({
          event: "preview_database_network_acceptance",
          result: "failed",
          phase: "cleanup",
          code: "lock_cleanup_unconfirmed",
        })
      );
      process.exitCode = 1;
    }
  }
  await Promise.allSettled(clients.map((client) => client.end({ timeout: 5 })));
}
