# EU Preview database alignment — 7 December 2026

The existing EU Supabase project now has the current platform application schema and four dedicated application roles. The release operator applied the reviewed schema and role files to `bylfizytgayoefuyliix` on PostgreSQL 17.6. The existing EU records were preserved. The Singapore project was not changed by these scripts.

Role passwords and Vercel connection bindings are deliberately outside these artifacts. The schema and role scripts initially created passwordless roles. After the owner's separate explicit approval, the release operator activated the four restricted roles and saved five sensitive, release-branch-only Vercel Preview connection variables. Actual network acceptance is recorded separately below; credential activation alone does not prove connectivity.

## Reviewed artifacts

| File | Purpose | SHA-256 |
| --- | --- | --- |
| `eu-preview-alignment.sql` | Add the missing platform schema and retain tenant policy boundaries | `370f3f495b885798cee7b4b998d8bfcb46783bff425c7c927a2614d7748e0cf2` |
| `eu-preview-roles.sql` | Provision the four passwordless EU roles and their explicit grants/policies | `fcfc6d7276d4c6ebc487a0cad509d3b685dfacf47f016482fbb037789bc9d59a` |
| `platform-role.sql` | Standalone scheduler-only portion, also included in the role script | `feba84fb0e14504b4b6191525e20b54314d448f9d3eea232b27765112d4ab202` |
| `live-tenant-acceptance-rollback.sql` | Real PostgreSQL tenant isolation test that rolls back all fixtures and temporary membership changes | `702074621a2cba1caa24544af42c75f7f4fd2849d85a21b3fe0bb8833ecc73c5` |

`live-role-verification.sql` reports catalog properties, grants and aggregate row counts. `role-manifest.json` maps the extra primary grants to their actual callers and lists service mutations. `alignment-plan.json` lists the created objects. None of these files contain a password, password verifier, connection credential or customer row value.

The schema baseline was candidate `ebf7fab39fcff91f388eba34502e8093a21fd939`. The release also needs the subsequent narrowly scoped database routing fixes; the schema files alone do not repair preauthentication code paths.

## Schema changes and preservation

The initial EU database had 67 public tables. Singapore had 95 application tables. Their exact intersection was 29 tables: 66 application tables were absent from EU, and 38 EU tables belonged to the existing legacy application. The final EU schema therefore has 133 public tables.

The alignment adds 66 tables, 20 columns, 181 constraints and 99 nonconstraint indexes. It preserves all existing tables and columns. It does not copy Singapore customer data, delete data, replace existing migration history, replay historical destructive migrations, or change global default privileges. The legacy EU functions, tables and policies remain in place.

All shared application tables were empty except `integration_provider`, which already contained 26 reference rows. The 38 legacy tables contained 67 rows. The release operator compared server-computed content checksums before and after the live alignment: all 93 existing rows across those 39 populated/preserved table surfaces matched. No customer values were exported for the rehearsal.

All 133 public tables have row level security enabled after alignment. Explicit per-object revocations prevent Supabase's existing default ACLs from granting anonymous/authenticated access to the new application tables, functions or sequences. The provider reference table keeps its existing public read behavior.

The script preserves the EU `BlogPost` shape because it matches the repository's slug-based primary key and active SQL callers. It does not copy Singapore's historical `BlogPost.id` primary key drift. Existing `jsonb`/timestamp-with-time-zone variants are compatible with the corresponding migrations and callers. `BrowserSession.expiresAt` keeps the existing migration's 30-minute default; active creation supplies an explicit expiry. Agent permission defaults match the current schema, migration and runtime constants; they were not inferred from a historical PR description.

The runtime's direct `DELETE` grant on `AgentExecution` is revoked to match migration `0058_runtime_grants_repair`. This is a direct privilege statement, not a claim of immutable audit retention: the repository's existing `AgentTask` foreign-key cascade remains unchanged.

## Role boundaries

Every application role is `LOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE` and `NOINHERIT`. None owns a public object, can create objects in `public`, or inherits another role. The SQL files do not set a password.

| Role | Intended connection | Allowed scope |
| --- | --- | --- |
| `zooka_runtime` | `DATABASE_URL_TENANT` | Current tenant policies and grants; no bootstrap credential tables or direct execution deletion |
| `zooka_primary` | `DATABASE_URL` / `POSTGRES_URL` | The same tenant policies on ordinary application tables, plus explicit operations for the seven current standalone callers below |
| `zooka_service` | `DATABASE_URL_SERVICE` | Explicit `SELECT` on the 95 application relations for administrative reporting/backup and specific mutations on 28 bootstrap/server tables |
| `zooka_platform` | `DATABASE_URL_PLATFORM` | Only the queue/lease columns used by the scheduler and the necessary `SchedulerRun` columns |

The primary role's exceptions are:

| Table | Operations without tenant settings | Current caller |
| --- | --- | --- |
| `BlogPost` | SELECT, INSERT, UPDATE | `lib/blog/store.ts` |
| `Project` | SELECT, INSERT, UPDATE | `lib/db/projects.ts` |
| `token_wallets` | SELECT, INSERT, UPDATE | `lib/db/token-wallets.ts` |
| `token_grants` | SELECT, INSERT | `lib/db/token-wallets.ts` |
| `CreditLedger` | SELECT, INSERT | `lib/saas/credits.ts` |
| `AgentSchedule` | SELECT, UPDATE | `materialiseDueSchedules` before tenant selection |
| `AgentTask` | SELECT, INSERT | `materialiseDueSchedules` before tenant selection |

These are separate policies for a server-only credential. They do not broaden `zooka_runtime`, `anon` or `authenticated`. Primary/runtime cannot insert `User` or read password reset credentials. Service writes to integration usage counters and audit rows are explicit; the corresponding helpers must use the service handle.

The platform role can read only the columns selected by `lib/agents/scheduler.ts` from `AgentTask` and `AgentExecution`. It can insert `SchedulerRun.status`, read the returned `id`, and update outcome columns. It cannot read account data, workspace secrets, execution results or agent identities, and cannot change the queue rows. Its connection must use direct/session mode on port 5432 because the overlap advisory lock is session-scoped.

## Verification completed

The local rehearsal reconstructs the exact original EU table schema, policies, functions and relevant grants, then inserts synthetic rows matching the original table counts. It models the observed Supabase default ACLs and loads the real pgvector extension. It applies alignment and role provisioning twice and checks preservation and least privilege.

The recorded rehearsal has 41 passing checks. It exercises account/workspace bootstrap, single-use verification and reset tokens, guest/phone bookkeeping, connector quota upserts and audit sequence rights, shared webhook limiter DML, primary blog/project/wallet/credit/schedule operations, and every direct scheduler SQL operation. Negative checks cover bootstrap access through primary/runtime, service object creation, direct audit deletion, direct legacy reads, anonymous application access, forged tenant reads, foreign tenant insertion and absent tenant context.

The local engine is PGlite 0.6.1 / PostgreSQL 19.0. It proves SQL behavior and repeatability, but does not establish PostgreSQL 17 network authentication or pooler behavior. The release operator separately applied the alignment and roles successfully to the real EU PostgreSQL 17.6 database and ran the live tenant acceptance file there.

Hosted role creation gave the management role `ADMIN TRUE`, `SET FALSE`, `INHERIT FALSE` on the runtime role. The acceptance test therefore grants management `SET` only inside its test transaction, runs the tenant assertions, and explicitly rolls back. Both local and live checks confirmed that the original membership/options were restored and no synthetic accounts or chats remained.

The live catalog verification reports four safe roles, 133 tables with RLS, 67 legacy rows plus 26 provider rows, zero application accounts/workspaces/chats, no direct execution DELETE, no direct legacy grants, no sensitive platform access, and no anonymous/authenticated privileges on the new application sequences.

### Remaining database advisories

The post-change Supabase security, performance and health checks all completed. `advisory-summary.json` records zero critical findings and ten warning groups; this is not a clean advisory report for the whole project. The warnings include anonymous/authenticated exposure of the 39 preserved legacy/reference surfaces, three preexisting SECURITY DEFINER functions executable by each API role, 12 functions with mutable search paths, four extensions in `public`, and one leaked-password-protection warning. Performance warnings cover 106 RLS init-plan cases, 148 multiple-permissive-policy cases and one duplicate index. These are reported counts from the advisor, not counts of distinct customer records. No broad legacy-policy or performance rewrite was included in this alignment.

## Reproduce the synthetic rehearsal

From the repository root, with Node.js 24 and npm available:

```sh
npm ci --prefix docs/release/eu-preview-20261207/rehearsal-deps --ignore-scripts --no-audit --no-fund
node docs/release/eu-preview-20261207/rehearse.mjs
```

`rehearsal-deps/package.json` and its lockfile pin PGlite 0.6.1 and pgvector 0.1.1. Do not commit `node_modules`. The harness reads `eu-synthetic-baseline.sql`, `rehearsal-fixture.json`, the reviewed SQL files and the plan. It has no live connection URL, uses no credential, and contacts no database service. All synthetic data remains in the disposable in-process database.

`rehearsal-result.json` includes the engine version, both SQL hashes and every assertion result. Rerunning the harness regenerates that local report.

## Activation requirements and remaining limits

The SQL is provisioned, but application activation requires the reviewed code changes and verified Vercel bindings. Preauthentication user creation, password reset and workspace discovery must use the service handle. Connector usage/audit helpers must use that handle, and the webhook limiter must accept the already provisioned secure table without running owner-only DDL. Account deletion must refuse before external blob deletion when its database role cannot complete the required operations. No broader DELETE grant is part of this release.

The existing `/api/admin/backup` handler enumerates every public table. The EU service credential intentionally lacks direct rights on the 38 preserved legacy tables, so both full and redacted versions of that endpoint fail on EU. Management/workflow backup is required for the complete EU project. The release does not grant the Preview app access to unrelated legacy rows to satisfy that endpoint.

No full database dump or restore was performed during this work. The preservation evidence is the live before/after content-checksum comparison, the rollback acceptance checks, and the synthetic rehearsal.

Existing legacy PUBLIC-executable SECURITY DEFINER statistics functions remain unchanged. The direct-table denial results do not claim those preexisting functions disappeared.

No application credential is contained in these artifacts. The actual Supavisor hostname must come from the project connection settings; the region alone does not establish its numbered hostname. Direct project metadata confirms `db.bylfizytgayoefuyliix.supabase.co`, but that is not a substitute for the actual shared pooler host. Final connection tests must prove that each URL reaches the intended EU database with its intended role, and that the platform connection retains the same session for advisory lock acquisition and release.

### Approved credential activation

After the owner explicitly approved persistent credentials for the four EU roles and protected Preview storage, provider migration `release_530_eu_application_role_credentials` succeeded. A subsequent catalog read confirmed that all four passwords are set and their restricted attributes remain intact. Passwords and SCRAM verifiers are absent from Git, this document and deployment logs. This activation must not be repeated as part of schema rehearsal.

The five sensitive Vercel variables apply only to `preview/release-2026-12-07`: `DATABASE_URL` and `POSTGRES_URL` are identical and use `zooka_primary`; tenant and service use their separate credentials; platform uses `zooka_platform`. Primary, alias, tenant and service use transaction port 6543, while platform uses session port 5432. Every URL requests `sslmode=verify-full`. These branch overrides take precedence over the unchanged generic Preview defaults. No production credential, database flag or build setting was changed.

### Network acceptance at activation

The operator subsequently verified the EU project's Connect dialog in the authenticated Supabase dashboard: its shared pooler is `aws-1-eu-west-1.pooler.supabase.com`, with session mode on port 5432. This is an observed project setting, not an inference from its region.

`node scripts/audit/verify-preview-database.mjs` is a dedicated network acceptance command for a Preview build. It requires the exact EU destinations and role names, full TLS certificate verification, matching primary aliases, tenant enforcement enabled, and paid generation disabled before it opens a connection. It authenticates the four application roles, reads their catalog properties and the schema count, and proves advisory-lock exclusion and release between two session-mode connections. It does not read or modify application rows. It always closes its clients and emits only nonsecret results or bounded error codes.

Run this command through a deployment-specific build command before `pnpm run build`; do not change the Production build command. A committed probe is not a passing network result: record the actual deployment ID, SHA and emitted acceptance result separately when it has run successfully.

The first real network attempt, deployment `dpl_4Zp5aphrnV1LYGLsaj3Bo1jFYyVj` on `1dcafbe590fe026d9fa5390922c5a9a211e38648`, passed its configuration checks and then stopped in `network_roles` with `SELF_SIGNED_CERT_IN_CHAIN`. No application rows were read or written. Supabase's shared pooler uses its own certificate authority, which the default Node trust store does not include. This result requires the official CA, not disabled certificate verification.

### Supabase TLS trust anchor

The public CA was retrieved from the [official Supabase download](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt). Its location is independently recorded in the [dashboard configuration](https://github.com/supabase/supabase/blob/aa0559b29413877b00cae85bf2475782a5bf8044/apps/studio/hooks/custom-content/custom-content.json) and the [official connection guide](https://github.com/supabase/supabase/blob/aa0559b29413877b00cae85bf2475782a5bf8044/apps/docs/content/guides/integrations/build-a-supabase-oauth-integration/database-token-access-for-trusted-partners.mdx). The guide states that this CA covers projects and the shared pooler.

- Subject/issuer: `Supabase Root 2021 CA`, `Supabase Inc`.
- Validity: 28 April 2021 through 26 April 2031.
- Downloaded PEM SHA-256: `700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7`.
- X.509 DER SHA-256 fingerprint: `807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA`.

The connection helper bundles this public CA for recognized Supabase destinations that explicitly request `verify-full`. It sets `rejectUnauthorized: true` and preserves the driver's normal server-name and hostname verification. Other connection settings retain their existing behavior. The same helper is used by the standalone network probe and application constructors, so passing the probe exercises the application's trust configuration. The CA is public certificate material, not an application credential.
