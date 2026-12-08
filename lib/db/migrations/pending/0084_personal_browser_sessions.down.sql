-- An application rollback must not restore workspace-wide access to personal
-- pages or screenshots. Keep these policies, FORCE RLS and revoked grants even
-- when the tables happen to be empty. Recovery requires a reviewed forward fix.
DO $$
BEGIN
  RAISE EXCEPTION 'forward_only: personal browser ownership isolation cannot be removed by rollback'
    USING HINT = 'Keep migration 0084 in place. Roll back only to an actor-aware application build, or disable personal browser entrypoints until a forward fix is available.';
END $$;
