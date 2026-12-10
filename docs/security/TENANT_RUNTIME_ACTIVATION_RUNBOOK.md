# Tenant runtime activation runbook

Turns on database-enforced tenant isolation in production: tenant-scoped requests run on the
restricted `zooka_runtime` role (RLS enforced) instead of the owner role (RLS bypassed). This is the
operational half of `TENANT_RUNTIME_CUTOVER_PLAN.md`. Nothing here runs automatically; the owner
executes each step.

## What the code guarantees (tested on every PR by the gate)

| Guarantee | Test |
|---|---|
| Two independent connections on `zooka_runtime` cannot see or write each other's rows | `tenant-real-connection.test.ts` |
| The app's shared `db` handle, inside `runInTenantTransaction`, sees only its own tenant; a direct cross-tenant query by id returns 0 rows | `tenant-db-proxy.test.ts` (seeds two throwaway workspaces) |
| Every tenant transaction refuses a superuser or BYPASSRLS role, so a `DATABASE_URL_TENANT` pointing at the owner fails loudly | `tenant-runtime-guard.test.ts` |
| A production host is refused unless `TENANT_RUNTIME_PRODUCTION_APPROVED=yes`; the primary URL is always refused | `tenant-runtime-guard.test.ts` |
| The runtime role cannot disable RLS, alter tables, or escalate itself | `tenant-scope.test.ts` |

## Connection and role preflight

Review the public schema, applied migrations, policies and role grants on the target project using
catalog queries and the existing Production migration workflow in plan mode. Verify the deployed
SHA, Vercel target and approved project binding. Preview uses the isolated European project.
Production uses Singapore. Each environment needs credentials issued for its own project.
[Connection policy](../../lib/db/connection-policy.ts)

| Vercel configuration | Acceptance evidence |
|---|---|
| `DATABASE_URL` and any configured `POSTGRES_URL` alias | The primary connection authenticates to the expected project with TLS verification. It serves work outside the tenant transaction. |
| `DATABASE_URL_TENANT` | A distinct credential connects as the reviewed tenant role. Its permitted tables enforce tenant policies. |
| `DATABASE_URL_SERVICE` | The bootstrap role has the reviewed grants for onboarding, membership and subscription operations. An absent service connection makes administrative writes fail once tenant enforcement is enabled. [Administrative writes](../../lib/db/queries.ts) |
| `DATABASE_URL_PLATFORM` | The scheduler uses a separate session connection on port 5432. Verify the approved column grants on `AgentTask`, `AgentExecution` and `SchedulerRun`. The scheduler loses its primary-connection fallback when enforcement is enabled. [Scheduler connection](../../lib/db/platform-client.ts) |

Open a fresh session through each candidate credential using the approved secret source. Run this
read-only check in that session and compare the result with the reviewed role for that channel.

```sql
SELECT current_user, r.rolcanlogin, r.rolsuper, r.rolbypassrls
FROM pg_catalog.pg_roles AS r
WHERE r.rolname = current_user;
```

The tenant role must be able to log in and must have neither superuser nor BYPASSRLS privileges.
Check table ownership and applicable policies as well as grants. For example, tenant reads and
writes to `Chat` and `Document` belong on the tenant connection. Initial creation of a `User`,
`Organization` and first `OrganizationMember` belongs on the bootstrap path. Check the scheduler's
column grants with `has_column_privilege`. Compare grants with each channel's required operations,
including operations it must refuse. The [Preview grant inventory](../release/eu-preview-20261207/role-manifest.json)
and [scheduler grants](../release/eu-preview-20261207/platform-role.sql) describe the rehearsal.
Review Singapore against its own schema and deployed code before applying any changes there.

## Rehearsal and activation

1. Record the current deployment and a tested rollback target. Preserve the environment's previous
   settings and protected references to its credentials. Stage any required role changes through
   the existing review, migration and backup process. Keep production credentials out of Preview.
2. On the isolated Preview branch, configure the reviewed connections and `TENANT_RLS_ENABLED=on`.
   Exercise the exact candidate with two authorized test accounts in separate workspaces. Test sign-in,
   onboarding, membership or invitations, and access to each workspace's own document. Verify that
   the other test account is denied that document through the normal application. Confirm scheduler
   selection and the expected evidence in isolated tests, with no paid provider work.
3. After independent review, exact-head CI and hosted acceptance pass, stage the approved
   Production configuration with its Singapore credentials. The tenant runtime requires both
   `TENANT_RLS_ENABLED=on` and `TENANT_RUNTIME_PRODUCTION_APPROVED=yes` on Production.
   [Tenant runtime checks](../../lib/db/tenant-client.ts)
4. Promote through the existing release gates. Verify the live deployment SHA and repeat the approved
   sign-in, tenant, bootstrap and scheduler checks. Monitor tenant-scope, binding and grant errors
   for 30 minutes. Retain the results by environment and deployment without credentials or user data.

## Rollback

If acceptance fails after promotion, restore the previously verified compatible deployment through
the existing rollback gate. Restore its recorded Vercel settings before building a replacement.
When recreating that release, restore all changed connection settings as well as the original
tenant flag. A new deployment is required for updated Vercel variables to take effect. Changing
the flag alone leaves an explicit scheduler URL active. Verify the domain, deployment SHA,
sign-in, tenant access and scheduler health after rollback. Changes to database roles, policies or
grants persist across a deployment rollback and require their separately reviewed recovery path.

## Known limits

- RLS protects the tables that have policies; `tenant-coverage-guard.test.ts` lists the tenant tables
  and fails if a new one ships without a policy.
- A connection that *can* set `app.organization_id` can claim any tenant in SQL; the application sets
  it only from the authenticated session (`commander-rls-policies.test.ts` case 13 states this limit).
