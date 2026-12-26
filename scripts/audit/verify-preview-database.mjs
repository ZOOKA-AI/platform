/**
 * Read-only network acceptance for the canonical EU Preview database.
 * Run in an explicitly selected Preview build after its private bindings are set.
 * Uses catalog reads and temporary advisory locks; never reads application rows.
 * Default (or --post-settings) checks the release. Explicit --pre-settings
 * and --baseline check only the pre-0091 and historical EU schemas respectively.
 * Connection strings, passwords and raw driver errors must never enter the log.
 */
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import {
  SETTINGS_BOOTSTRAP_ACCESS,
  SETTINGS_PREDICATE,
} from "../../lib/db/settings-scope.mjs";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";

const PROJECT = "bylfizytgayoefuyliix";
const POOLER = "aws-1-eu-west-1.pooler.supabase.com";
const v6Ref = "codex/zooka-v6-qa";
const baseChannels = [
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
      (url.port === channel.port ||
        (channel.role === "zooka_approval_reporter" && url.port === "5432")) &&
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

// Match the reviewed names, not just the count. The historical manifest
// predates the personal integration table. Never infer the stage from the DB.
function expectedTables(stage) {
  const plan = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/release/eu-preview-20261207/alignment-plan.json",
        import.meta.url
      ),
      "utf8"
    )
  );
  const tables = new Set([
    ...plan.new_tables,
    ...plan.existing_shared_tables,
    ...plan.preserved_legacy_tables,
  ]);
  requireCondition(tables.size === 133, "invalid_preview_manifest");
  if (stage === "--baseline") {
    return tables;
  }
  tables.add("personal_integration_connection");
  if (stage === "--pre-settings") {
    return tables;
  }
  requireCondition(
    stage === "--post-settings" || stage === "--v6",
    "invalid_schema_stage"
  );
  if (stage === "--v6") {
    tables.add("approval_alert_delivery");
  }
  tables.add("account_password_factor");
  tables.add("account_profile");
  return tables;
}

// One catalog snapshot per connection. Enforce the exact non-owner grants,
// including column-only UPDATE, and both sides of the actor policy.
export async function verifyPreviewSchema(sql, stage = "--post-settings") {
  const expected = expectedTables(stage);
  const rows = await bounded(
    sql.unsafe(
      `
    SELECT c.relname, c.relrowsecurity,
      CASE WHEN c.relname = 'User' THEN
        ${SETTINGS_BOOTSTRAP_ACCESS}
        -- Authentication loads the user row, not only the password factor.
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            AND NOT pg_catalog.has_column_privilege('zooka_service', c.oid, a.attnum, 'SELECT'))
      WHEN c.relname IN ('account_password_factor', 'account_profile') THEN
        c.relkind = 'r' AND c.relpersistence = 'p' AND NOT c.relispartition
        AND NOT c.relforcerowsecurity
        AND (SELECT count(*) = 1 AND bool_and(
          p.polname = 'zooka_settings_actor' AND p.polcmd = '*' AND p.polpermissive
          AND p.polroles = ARRAY['zooka_service'::regrole::oid]
          AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = $1
          AND p.polwithcheck IS NULL)
          FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
        AND (SELECT bool_and(g.grantee = 'zooka_service'::regrole AND NOT g.is_grantable AND g.grantor = c.relowner)
          AND string_agg(g.privilege_type, ',' ORDER BY g.privilege_type COLLATE "C") = 'DELETE,INSERT,SELECT'
          FROM pg_catalog.aclexplode(c.relacl) g WHERE g.grantee <> c.relowner)
        AND (SELECT bool_and(g.grantee = 'zooka_service'::regrole AND NOT g.is_grantable
            AND g.grantor = c.relowner AND g.privilege_type = 'UPDATE')
          AND string_agg(a.attname::text, ',' ORDER BY a.attname::text COLLATE "C") =
            CASE c.relname WHEN 'account_profile' THEN 'display_name,photo' ELSE 'last_step' END
          FROM pg_catalog.pg_attribute a, LATERAL pg_catalog.aclexplode(a.attacl) g
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND g.grantee <> c.relowner)
      ELSE true END AS access_ok
    FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  `,
      [SETTINGS_PREDICATE]
    )
  );
  requireCondition(
    rows.length === expected.size &&
      rows.every(
        (row) => expected.has(row.relname) && row.relrowsecurity === true
      ),
    "unexpected_preview_schema"
  );
  requireCondition(
    rows.every((row) => row.access_ok === true),
    "unsafe_settings_access"
  );
  return rows.length;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  await runProbe();
}

async function runProbe() {
  const clients = [];
  let lockContext;
  let phase = "configuration";
  let stage = process.argv[2] ?? "--post-settings";
  try {
    requireCondition(process.argv.length <= 3, "invalid_schema_stage");
    if (
      stage === "--release-build" &&
      process.env.VERCEL_ENV === "preview" &&
      process.env.VERCEL_GIT_COMMIT_REF === v6Ref
    ) {
      // V6 cannot inherit an older stage selection. Validate every connection
      // before opening the first one, including the independent read-only role.
      stage = "--v6";
    } else if (stage === "--release-build") {
      if (
        process.env.VERCEL_ENV !== "preview" ||
        process.env.VERCEL_GIT_COMMIT_REF !== "codex/zooka-cleanup-v5-ci-only"
      ) {
        return;
      }
      // Pin the reviewed stage explicitly. Never infer it from a partial schema.
      const configured =
        process.env.ZOOKA_PREVIEW_SCHEMA_STAGE ?? "pre-settings";
      requireCondition(
        configured === "pre-settings" || configured === "post-settings",
        "invalid_schema_stage"
      );
      stage = `--${configured}`;
    }
    expectedTables(stage);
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
    const channels =
      stage === "--v6"
        ? [
            ...baseChannels,
            {
              key: "DATABASE_URL_APPROVAL_REPORTER",
              role: "zooka_approval_reporter",
              port: "6543",
            },
          ]
        : baseChannels;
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
          rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolinherit, rolreplication,
          has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
          EXISTS (SELECT FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace
            AND relowner = current_user::regrole) AS owns_public_object,
          EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = current_user::regrole) AS member_of_role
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
        !identity.rolsuper &&
          !identity.rolbypassrls &&
          !identity.rolcreatedb &&
          !identity.rolcreaterole &&
          !identity.rolinherit &&
          !identity.rolreplication &&
          !identity.can_create_public &&
          !identity.owns_public_object &&
          !identity.member_of_role,
        "unsafe_application_role"
      );
      if (channels[i].role === "zooka_approval_reporter") {
        const [acl] = await bounded(clients[i]`
          SELECT current_user=session_user
            AND row_security_active('public."AgentApproval"'::regclass)
            AND (SELECT relforcerowsecurity FROM pg_class WHERE oid='public."AgentApproval"'::regclass)
            AND (SELECT relforcerowsecurity FROM pg_class WHERE oid='public.approval_alert_delivery'::regclass)
            AND NOT has_table_privilege(current_user,'public."AgentApproval"','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            AND NOT has_any_column_privilege(current_user,'public."AgentApproval"','INSERT,UPDATE,REFERENCES')
            AND (SELECT array_agg(attname::text ORDER BY attname::text COLLATE "C")
              FROM pg_attribute WHERE attrelid='public."AgentApproval"'::regclass
                AND attnum>0 AND NOT attisdropped AND has_column_privilege(current_user,attrelid,attnum,'SELECT'))
              = ARRAY['createdAt','id','organizationId','status','taskId']
            AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
              AND tablename='AgentApproval' AND policyname='approval_reporter_select'
              AND cmd='SELECT' AND roles=ARRAY['zooka_approval_reporter']::name[] AND qual='true')
            AS reporter_ok
        `);
        requireCondition(
          acl?.reporter_ok === true,
          "unexpected_preview_reporter"
        );
      }
      roleResults.push({
        role: identity.role,
        authenticated: true,
        restricted: true,
        publicTables: await verifyPreviewSchema(clients[i], stage),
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
        schemaStage: stage.slice(2),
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
    await Promise.allSettled(
      clients.map((client) => client.end({ timeout: 5 }))
    );
  }
}
