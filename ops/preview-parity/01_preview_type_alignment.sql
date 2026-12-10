-- Preview only. Production untouched.
-- Both tables had 0 rows, so the casts cannot lose data.
BEGIN;
-- Postgres will not alter a column referenced by a policy, so swap the policy atomically.
DROP POLICY IF EXISTS "tenant_isolation" ON public.integration_connection;
ALTER TABLE public.integration_connection
  ALTER COLUMN workspace_id TYPE uuid USING workspace_id::uuid;
CREATE POLICY "tenant_isolation" ON public.integration_connection
  AS PERMISSIVE FOR SELECT TO public
  USING ((workspace_id)::text = (app_platform_org())::text);
ALTER TABLE public."BlogPost"
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
COMMIT;
