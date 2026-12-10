# Migration release stage

Schema changes are released separately from code. A Vercel deploy never runs DDL.

## Flow

1. **PR** adds `lib/db/migrations/pending/NNNN_name.sql` (and, if the admin route needs it, the
   same statements as a named step in `app/api/admin/migrate/route.ts`; a unit test keeps them equal).
2. **Merge to main.** `migration-release-stage.yml` runs a read-only plan against production. If any
   file is pending it opens (or comments on) one issue labelled `migration-approval`. Nothing is applied.
3. **Approval.** The owner approves in writing, naming the files.
4. **Apply.** Run `db-migrate-production` with `mode=apply`, `files=<named files in order>`,
   `confirm=APPLY`. The job runs in the `production-migrations` environment; configure required
   reviewers there (Settings > Environments) so it also waits for a GitHub approval.
5. **Verify.** The workflow re-plans after applying; the issue is closed by hand with the run link.

## `/api/admin/migrate`

Kept for the steps that live in the route, but it no longer applies anything by default:

| Request | Effect |
|---|---|
| no or wrong `x-migration-token` | 401, logged, no database write |
| token, no body | **plan**: read-only report (steps, tables, security stats); audit row `schema.migrate.plan` |
| token + `{"apply":[...]}` without `"confirm":"APPLY"` | still plan |
| token + unknown step name | 400 with the list of valid steps |
| token + `{"apply":["step", ...], "confirm":"APPLY"}` | applies only those steps, each statement with `lock_timeout 3s`, `statement_timeout 60s`; audit row `schema.migrate.apply` |
| a second apply while one runs | 409 `migration_in_progress` (advisory lock); audit row outcome `busy` |

A post-deploy hook that calls the route with no body therefore changes nothing.

## Rollback

Revert the PR that changed the route or workflows. Data and schema are untouched by this change.
