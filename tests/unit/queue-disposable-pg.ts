import postgres from "postgres";

// Full Gate uses a disposable PostgreSQL service. The focused studio suite
// can also opt in on loopback with the same CI role and fresh database checks.
export const inQueueGate =
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.GITHUB_WORKFLOW === "gate";

export const focusedStudioTest =
  process.env.ZOOKA_STUDIO_TEST_PG === "new-loopback-only";

const databases = [
  "zooka_queue_test",
  "zooka_queue_rls_test",
  "zooka_queue_lifetime_test",
  "zooka_atomic_test",
  "zooka_recovery_ledger_test",
  "zooka_scheduler_http_test",
  "zooka_manual_scheduler_test",
  "zooka_settings_replay_test",
  "zooka_studio_approval_test",
  "zooka_document_cycle_test",
  "zooka_chat_approval_test",
] as const;

function gateUrl(value: string | undefined, role: "ci" | "zooka_runtime") {
  // Never include the URL in a thrown error or allow connection options to
  // override the host, database, or role.
  if (value && URL.canParse(value)) {
    const u = new URL(value);
    if (
      u.protocol === "postgresql:" &&
      u.hostname === "127.0.0.1" &&
      u.port === "5432" &&
      u.pathname === "/ci" &&
      u.username === role &&
      u.password &&
      !u.search &&
      !u.hash
    ) {
      return u;
    }
  }
  throw new Error("Invalid gate queue database configuration");
}

export async function createGateQueueDatabase(
  name: (typeof databases)[number]
) {
  const studioOnly = focusedStudioTest && name === "zooka_studio_approval_test";
  if (!(inQueueGate || studioOnly) || !databases.includes(name)) {
    throw new Error("Gate-only queue database required");
  }
  const admin = gateUrl(process.env.ZOOKA_TEST_PG_ADMIN, "ci");
  const runtime = gateUrl(process.env.ZOOKA_TEST_PG_RUNTIME, "zooka_runtime");
  const sql = postgres(admin.href, { max: 1 });
  try {
    const [check] = await sql`
      SELECT current_database() = 'ci' AND current_user = 'ci'
        AND EXISTS (
          SELECT 1 FROM pg_roles
          WHERE rolname = 'zooka_runtime' AND rolcanlogin
            AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)
        ) AS ok`;
    if (!check?.ok) {
      throw new Error("Unsafe gate queue database roles");
    }
    // A pre-existing database is an error. Never reuse or drop it.
    await sql`CREATE DATABASE ${sql(name)}`;
  } finally {
    await sql.end({ timeout: 5 });
  }
  admin.pathname = `/${name}`;
  runtime.pathname = `/${name}`;
  return { adminUrl: admin.href, runtimeUrl: runtime.href };
}

export async function grantQueueFixtureRead(
  admin: ReturnType<typeof postgres>
) {
  if (inQueueGate) {
    await admin`GRANT SELECT ON "AgentTask", "AgentApproval", "AgentDecision" TO zooka_runtime`;
  } else {
    await admin`GRANT SELECT ON "AgentTask", "AgentApproval", "AgentDecision" TO queue_isolated_runtime`;
  }
}
