# Migration release stage

Schema changes are released separately from code. A Vercel deploy never runs DDL.

## Flow

1. **PR** adds `lib/db/migrations/pending/NNNN_name.sql` (and, if the admin route needs it, the
   same statements as a named step in `app/api/admin/migrate/route.ts`; a unit test keeps them equal).
2. **Merge to main.** `migration-release-stage.yml` runs a read-only plan against production. If any
   file is pending it opens (or comments on) one issue labelled `migration-approval` that says **how
   many** files are pending, never which. The repository is public (owner decision 2026-12-12): no
   GitHub log, summary or issue carries table, file, index or role names, row counts or data.
   A plan that fails to run fails the job; it is never read as "nothing pending".
3. **Names.** A platform admin runs `node scripts/release/migration-plan.mjs` locally with production
   access to see which files and tables are pending (outside GitHub Actions the script prints full
   detail).
4. **Approval.** The owner approves in writing, naming the files.
5. **Apply.** Run `db-migrate-production` with `mode=apply`, `files=<named files in order>`,
   `confirm=APPLY`. The job runs in the `production-migrations` environment; configure required
   reviewers there (Settings > Environments) so it also waits for a GitHub approval. The log shows
   `file k/N` and, on failure, the SQLSTATE only. The `files` input itself is visible in the run
   (the files are public in the repository; residual, accepted).
6. **Verify.** The workflow re-plans after applying (count only); confirm the names locally, then
   close the issue by hand with the run link.

### Audited foreign-key indexes (#365)

`pending/0090_fk_indexes.sql` preserves the 37 audited index targets with a unique migration number; the original draft's 0075 number is already in use by a different migration. The self-hosted runner skips this production-specific file. The ordinary release plan now reports every uncovered or incompatible target, including invalid indexes. On an authorized catalog-readable connection, the separate `node scripts/release/migration-plan.mjs --preflight-fk-indexes` command reports the full inventory and exits nonzero for incompatible targets. It cannot be combined with apply.

Only an explicitly approved apply may execute the concurrent statements in autocommit. The runner checks the entire batch before its first index build, rechecks before each build, recognizes equivalent valid live ready nonpartial B-tree leading keys (not INCLUDE-only columns), and checks validity afterward. After interruption, inventory again: completed indexes are skipped, invalid or conflicting indexes block; the runner does not remove them. Confirm the actual target catalog, restore readiness and disposable PostgreSQL apply-twice evidence before approval. A static or fixture test does not establish readiness of the hosted database.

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
