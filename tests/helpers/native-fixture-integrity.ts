import { isDeepStrictEqual } from "node:util";
import type postgres from "postgres";

/**
 * Native suites share the database already built by the complete CI migration
 * ladder. Replaying old migrations here would undo later grants and membership
 * policies. Require that final state; seed test data without rewriting it.
 */
export async function assertNativeFixtureIntegrity(admin: postgres.Sql) {
  const [privileges] = await admin`
    select
      has_table_privilege('zooka_runtime', 'public."MailAudit"', 'DELETE') as mail_delete,
      has_table_privilege('zooka_runtime', 'public."AgentExecution"', 'DELETE') as execution_delete,
      has_column_privilege('zooka_runtime', 'public."AgentExportReplay"', 'fingerprint', 'UPDATE') as replay_identity_update,
      has_column_privilege('zooka_runtime', 'public."AgentExportReplay"', 'responseBody', 'UPDATE') as replay_response_update,
      has_table_privilege('zooka_runtime', 'public."SchedulerRun"', 'SELECT') as scheduler_select,
      has_table_privilege('zooka_runtime', 'public."SchedulerRun"', 'INSERT') as scheduler_insert,
      has_table_privilege('zooka_runtime', 'public."SchedulerRun"', 'UPDATE') as scheduler_update,
      has_sequence_privilege('zooka_runtime', 'public.agent_memory_id_seq', 'USAGE')
        and has_sequence_privilege('zooka_runtime', 'public.agent_memory_id_seq', 'SELECT') as memory_sequence,
      has_sequence_privilege('zooka_runtime', 'public.creative_usage_id_seq', 'USAGE')
        and has_sequence_privilege('zooka_runtime', 'public.creative_usage_id_seq', 'SELECT') as creative_sequence,
      has_sequence_privilege('zooka_runtime', 'public.token_grants_id_seq', 'USAGE')
        and has_sequence_privilege('zooka_runtime', 'public.token_grants_id_seq', 'SELECT') as token_sequence,
      to_regclass('public.personal_integration_connection') is not null
        and (select count(*) = 3 from pg_attribute
          where attrelid = 'public."AgentTask"'::regclass and not attisdropped
            and attname in ('actorUserId', 'agentUsageReservationId', 'agentUsageReleaseRequested')) as personal_schema
  `;
  const expectedPrivileges = {
    mail_delete: false,
    execution_delete: false,
    replay_identity_update: false,
    replay_response_update: true,
    scheduler_select: false,
    scheduler_insert: false,
    scheduler_update: false,
    memory_sequence: true,
    creative_sequence: true,
    token_sequence: true,
    personal_schema: true,
  };
  if (!isDeepStrictEqual({ ...privileges }, expectedPrivileges)) {
    throw new Error(
      `Native suites require the complete migration ladder with its final privileges: ${JSON.stringify(privileges)}`
    );
  }

  const guardedTables = [
    "AgentIdentity",
    "AgentTask",
    "AgentDecision",
    "AgentApproval",
    "AgentDeployment",
    "AgentExecution",
    "AgentLaunchPlan",
    "AgentProject",
    "ProjectDocument",
  ];
  const policies = await admin<
    {
      tablename: string;
      policyname: string;
      qual: string | null;
      with_check: string | null;
    }[]
  >`
    select tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public' and tablename = any(${admin.array(guardedTables)}::text[])
  `;
  for (const table of guardedTables) {
    const policy = policies.find(
      (row) =>
        row.tablename === table &&
        row.policyname === `${table}_tenant_isolation`
    );
    if (!policy) {
      throw new Error(`${table}: the final tenant policy is missing`);
    }
    if (!/app_is_org_member/.test(policy.qual ?? "")) {
      throw new Error(
        `${table}: reads lost the authenticated membership condition`
      );
    }
    if (!/app_is_org_member/.test(policy.with_check ?? "")) {
      throw new Error(
        `${table}: writes lost the authenticated membership condition`
      );
    }
  }
}
