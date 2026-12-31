# Personal connections on isolated EU Preview — review bundle

Prepared on 8 December 2026 for **`bylfizytgayoefuyliix`, eu-west-1**. This bundle records local review and rehearsal only; external application status is tracked in [PR #539](https://github.com/ZOOKA-AI/platform/pull/539). Production is outside its scope.

## Why the Preview needs a compatibility layer

The live metadata snapshot showed that migrations 0082–0084 were absent: no personal connection table, task/schedule actor identity, usage reservation fields, or secret writer identity. The browser tables and the composite `OrganizationMember(organizationId,userId)` primary key already existed with compatible types.

The generic migrations install restrictive personal policies for `PUBLIC`. EU Preview uses four separately authenticated `NOBYPASSRLS`, `NOINHERIT` application roles. `zooka_service` resolves task actor metadata before a tenant context exists (`lib/agents/command-center.ts`, `getTaskDispatchMetadata` and `nextTaskDispatchMetadata`). `zooka_platform` selects queues across organizations before entering each task's persisted actor scope (`lib/agents/scheduler.ts`). Applying the generic policies alone would block these legitimate bootstrap reads. Platform also lacks `OrganizationMember` privileges and must not receive that table merely to evaluate an irrelevant personal-policy subquery.

The bundle therefore adds two intersecting controls:

1. Personal actor/owner predicates apply to the existing application roles that can access each table. Their ownership and membership expressions remain those of the exact repository migrations.
2. A separate restrictive `TO PUBLIC` policy admits only the explicitly documented SQL roles for that table. A newly granted, unrecognized reader remains denied even if someone gives it a permissive SELECT policy. The decision uses PostgreSQL `current_user`, not a request setting or JWT role field.

The service exception preserves its **existing table-wide administrative SELECT**. It is not a metadata-only database role. Existing service mutations and the unrelated legacy database remain unchanged. The scheduler keeps its existing column grants; its old `AgentTask.payload`, `title`, and `instruction` grants are not removed by this release.

## Exact change scope

`eu-personal-preview.sql` is one transaction with a five-second lock timeout and a sixty-second statement timeout. It contains the byte-exact repository files, in order:

- `0082_personal_integration_connections.sql`
- `0083_task_actor_identity.sql`
- `0084_personal_browser_sessions.sql`

Each embedded file carries its SHA-256, generated directly from the source. `build-preview-sql.mjs` assembles the artifact from these files, `preflight.sql`, `compatibility.sql`, and `postflight.sql`; it does not edit historical migrations or migration-history rows.

The only additional grants are:

| Role | Table | Added privilege |
| --- | --- | --- |
| `zooka_platform` | `AgentTask` | SELECT on `actorUserId` |
| `zooka_platform` | `AgentSchedule` | SELECT on `id`, `organizationId`, `actorUserId`, `enabled`, `nextRunAt`, `tool` |

A SELECT policy for the platform role is added on `AgentSchedule`. No queue mutation, membership-table read, execution-result read, credential read, inherited role, ownership, BYPASSRLS, password, or global default-privilege change is part of the deployment SQL. `zooka_primary` and `zooka_service` receive no grant on the new personal connection table; the active personal callers use the tenant connection.

The PUBLIC role boundary is deliberately specific:

| Table | Roles admitted by the additional boundary |
| --- | --- |
| `personal_integration_connection` | app, runtime |
| `AgentTask` | app, runtime, primary, service, platform |
| `AgentSchedule`, `AgentExecution` | runtime, primary, service, platform |
| `AgentApproval`, `AgentDecision` | app, runtime, primary, service |
| `BrowserSession`, `BrowserEvent`, `BrowserEvidence` | runtime, primary, service |

All names in that table have the `zooka_` prefix. Admission through this restrictive boundary never supplies a missing ACL or permissive policy.

### Primary connection requires an active organization

The previous primary materializer policies allowed unrestricted SELECT/INSERT on `AgentTask` and SELECT/UPDATE on `AgentSchedule`. Personal ownership alone does not intersect these with the active organization: a person who belongs to two organizations could otherwise read their tasks in both, and actorless internal rows were readable without an organization setting.

The bundle adds `preview_primary_tenant_context`, restricted to `zooka_primary`, on those two tables. It requires row `organizationId` to match the transaction setting and passes the existing membership helper. It preserves every old policy definition while narrowing their combined effect. It does not restrict the service reporting or platform selector channels.

This is intentional for PR #539: `scheduler.ts` now materializes each schedule in `withCommanderScope(..., actorUserId)`, using the actor's runtime transaction. An old primary caller that omits organization context will fail closed. The other six personal task/browser tables already have primary tenant-context policies; the rehearsal also checks them with one user belonging to two organizations and with no active organization.

`primary-context-regression-before.json` records the actual failing missing-organization test before this gate was added. The final result records the same test passing together with dual-membership SELECT, INSERT, and UPDATE checks.

## Preflight and preservation

The preflight requires PostgreSQL 17, the observed EU legacy marker tables, postgres-owned RLS application tables, the composite membership key, and the existing membership helper. It checks the four LOGIN roles' safe attributes, no role memberships, no public ownership/CREATE, and no path by which app/runtime/primary/anon/authenticated can SET or inherit the service/platform roles.

For the eight affected existing tables it compares exact table and column ACLs with the observed snapshot. A second application permits only the explicitly listed new platform column grants. It also compares the original policies' commands, role sets, permissiveness and predicate hashes, and rejects unrecognized policy collisions before the source migrations can replace a name. Partial personal schema states require separate review.

Original-policy hashes cover exactly the tables whose policies this bundle changes. The remaining catalog slice is not rewritten by the bundle. The rehearsal fingerprints every original column value and original policy definition across all 18 captured tables before and after application. PostgreSQL may canonically format an unrelated reconstructed expression differently from the source catalog (for example an array cast in `SchedulerRun`); this is not used to excuse changes during migration.

The migration performs no ownership backfill from `createdBy`, payload hints, `connected_by`, or timestamps. Existing actor/reservation/writer fields remain NULL when added; `agentUsageReleaseRequested` starts false. Legacy browser owner strings and existing rows remain stored. Ambiguous external actorless tasks and browser sessions cannot be adopted by a workspace owner.

`anon` and `authenticated` remain revoked on every affected surface. The observed `postgres` and Supabase `service_role` roles have BYPASSRLS; that existing behavior remains. In particular, the existing Supabase default ACL grants `service_role` rights on the newly created table. This bundle does not claim to constrain a holder of that privileged server credential. The application role `zooka_service` is a different, restricted role and has no new personal-token grant.

## Reproduce the local rehearsal

Install the repository's pinned dependencies first. Then run:

```sh
PREVIEW_PG_BIN=/path/to/postgresql-17.12/bin \
PREVIEW_REHEARSAL_PARENT=/path/to/temporary-parent \
node docs/release/eu-personal-preview-20261208/rehearse.mjs
```

The harness requires **PostgreSQL 17.12** and accepts no database URL. It creates two independent new clusters, each on an automatically chosen loopback-only TCP port, with Unix sockets disabled. All database roles use temporary random SCRAM passwords generated in memory; the initial password file is owner-only and deleted after initialization. No real credential is used or printed. No existing cluster is opened. Each cluster is stopped and removed in `finally`.

Within each cluster the harness:

- Reconstructs the 18-table metadata slice and policy dependencies from `catalog-slice.json`.
- Inserts synthetic legacy records, applies the bundle, and verifies every original row value and policy definition is preserved.
- Inserts personal fixtures, applies the bundle again, and verifies idempotence, policy equality, token preservation, and lack of inferred legacy identities.
- Connects separately as runtime, primary, service, and platform. Actual LOGIN sessions are essential for SET ROLE tests; a management session using SET ROLE would not prove the same boundary.
- Tests owner A and ordinary member B in the **same organization and same agent**, plus C in another organization. All personal task, schedule, execution, approval, decision, browser, event, evidence and connection reads remain with the correct user.
- Exercises actorless internal allowlisting, ambiguous legacy denial, missing context, cross-organization forgery, JWT-role spoofing, actor/owner reassignment, browser-to-foreign-task linking, and current membership revocation.
- Tests service dispatch/reporting and the exact platform queue, schedule, expired-lease, capacity, advisory-lock and run-log operations. It also proves platform denial of membership, credentials, execution results, browser evidence, schedule instructions and queue writes.
- Gives an unexpected role both SELECT and a permissive policy locally and proves the PUBLIC restrictive boundary still denies it. Separately, it demonstrates preflight rejection for ACL drift and for original-policy drift.

`rehearsal-result.json` records the engine, SQL/catalog hashes and each assertion. It is marked incomplete before execution and overwritten with failure details on a failed run, preventing a stale success artifact. The checked-in result corresponds to the generated SQL hash, not to a live deployment.

## Limits and application review

This is a **catalog slice rehearsal**, not a test of the full 133-table EU database or all extensions. The available local PostgreSQL installation lacks vector/pg_trgm/unaccent, and no fake type was introduced. The included auth helpers model transaction claims; the UUID wrapper delegates to PostgreSQL's real built-in UUID generator. The personal credential strings are deliberately inert fixtures, not encryption or provider tests.

Trusted server code must resolve the authenticated user and set transaction identity. SQL custom GUCs do not authenticate someone who already holds a database login credential; the browser/client roles have no direct access here. Supabase Auth, TLS/pooler connectivity, Vercel environment bindings, Google OAuth consent and actual provider calls require their own acceptance.

Before an external application, the release operator must review the final commit and artifact hash, independently confirm the management tool is bound to **`bylfizytgayoefuyliix` in eu-west-1**, and obtain the independent review. The SQL marker/catalog checks are defensive schema checks, not proof of project identity. Use the complete transaction; do not apply the generic migrations separately and leave the compatibility layer for a later transaction. Do not replay the old EU alignment/role scripts or copy production grants.

**Reapply only this complete EU bundle.** Replaying raw 0083 or 0084 afterward drops and recreates the role-scoped personal policies as `TO PUBLIC`, removing this compatibility behavior and blocking the restricted service/platform paths again. A Vercel build does not apply these migrations automatically; deployment and database application are distinct reviewed actions.

If preflight fails, investigate the observed drift instead of editing grants or checks until it passes. Any post-application acceptance must distinguish catalog/schema success from actual browser/provider acceptance. Rollback before COMMIT is atomic; a later operational rollback should preserve the new table and stored connections rather than drop user data.
