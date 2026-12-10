# Preview parity changes — 2026-12-01

These files record the schema and policy changes applied to the **Neon preview database only**.
Production (Supabase Singapore) was not modified: it still has 93 policies before and after.

Why they live here and not in `migrations/`: the app uses Drizzle with a journal; injecting raw
SQL into that folder would break `drizzle-kit` ordering. These are environment-parity operations,
replayable by hand against a preview database.

| File | What it does |
|---|---|
| `01_preview_type_alignment.sql` | Aligns `integration_connection.workspace_id` varchar→uuid and `BlogPost.updated_at` timestamp→timestamptz. Drops and recreates `tenant_isolation` inside the same transaction because Postgres refuses to alter a column used by a policy. |
| `02_preview_policies.sql` | The 27 production policies that were missing in preview, plus the 2 `User` self policies ported to `app_private.session_user()` because preview has no Supabase `auth` schema. |

Evidence: preview ended at 96 tables, 12 views, 110 policies, 96/96 tables with RLS enabled,
784 rows unchanged. Blocked-by-nothing. Every statement was dry-run inside `BEGIN/ROLLBACK` first.
