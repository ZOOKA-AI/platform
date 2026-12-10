# Database environment binding

The release uses the owner's existing Supabase projects with explicit separation:

| Vercel environment | Supabase project | Purpose |
| --- | --- | --- |
| `production` | `krzfrsaquvmwctsajhlm` | Existing production data in Singapore |
| `preview` | `bylfizytgayoefuyliix` | Isolated acceptance data in Europe |

`lib/db/connection-policy.ts` validates the actual direct hostname or pooler
username before a deployed PostgreSQL client is constructed. A reference in a
password or query parameter does not identify a project. Unknown hosts, Neon,
another project, a different database, and connection identity overrides are
refused with a credential-free error. The canonical databases also require an
explicit deployment environment, preventing local tests from reaching them.
Ordinary local/CI PostgreSQL URLs remain supported outside Vercel.
Leave Vercel's injected environment variables blank in local `.env` files.

`DATABASE_URL` retains precedence over `POSTGRES_URL`. Both are checked when
configured, so removing the preferred variable cannot activate a stale connection.
The same binding covers standalone project, wallet, credits, blog, service,
scheduler, tenant and administrative backup clients. Scheduler fallback while
RLS is off is checked; with RLS on, its dedicated connection remains mandatory.

The URLs share a project, not privileges. Keep the main application, tenant,
bootstrap service and scheduler credentials separate and apply only their
required grants. The scheduler uses session advisory locks: its dedicated URL
must use direct/session pooling on port 5432, not transaction pooling on 6543.
While tenant enforcement is off and `DATABASE_URL_PLATFORM` is unset, the
scheduler may reuse the validated primary credential. For a canonical Supabase
shared pooler, it changes the explicit port from 6543 to 5432 after validating
both primary aliases. The credential, host, database and query remain unchanged.
An explicit platform URL on port 6543 is still refused.
The tenant URL remains distinct from the primary URL, and every
tenant transaction still rejects superuser and `BYPASSRLS` roles. Production
tenant activation additionally requires `TENANT_RUNTIME_PRODUCTION_APPROVED=yes`;
that flag cannot authorize Singapore from Preview.

## Deployment order

1. Reconcile and rehearse additive schema changes in a disposable database, then
   align the isolated EU schema and least-privilege roles. Preserve existing data.
2. Set all active Preview database channels, including both primary aliases, to
   EU credentials through protected provider settings. Do not copy production
   user records or credentials into the acceptance environment.
3. Rebuild the reviewed Preview and prove real sign-in, two-user isolation,
   document persistence, task recovery and provider acceptance on that build.
4. Before the production build, confirm each configured production channel points
   to Singapore and that the required runtime role checks pass. Do not turn on
   tenant enforcement until its role and grants have been verified.
5. Publish through the normal release gates and verify the deployed SHA and live
   routes. Roll back to the prior qualified deployment if post-release checks fail.

Unit tests cover direct/pooler parsing, cross-environment refusal, alias fallback,
production-approval boundaries, sanitized errors, and refusals before runtime
client creation. They do not replace hosted database or product acceptance.
Developer/admin tools such as `drizzle-kit` (`drizzle.config.ts`) and the separate
self-hosted migration/backup scripts still use their explicitly supplied target
connections; this runtime policy does not replace their operational target checks.
