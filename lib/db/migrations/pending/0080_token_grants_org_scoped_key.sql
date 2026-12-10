-- 0080 — token_grants.grant_key must be unique per workspace, not globally.
--
-- Before this migration token_grants.grant_key carried a global UNIQUE constraint.
-- ensureWalletForCurrentPeriod built the key as plan:<plan>:<YYYY-MM>, so the first
-- workspace provisioned in a month consumed the key; every later workspace on the
-- same plan hit the "already granted" early return and was left with no
-- token_wallets row. charge() then failed with «لا توجد محفظة توكنز لهذه المساحة»
-- and wallet_balance reported {plan:null, wallet:null}.
--
-- The code now includes the organization in the grant key; this migration aligns
-- the constraint with that key so two workspaces can never collide.

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'token_grants'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) LIKE '%(grant_key)%'
  LOOP
    EXECUTE format('ALTER TABLE token_grants DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS token_grants_org_grant_key_uniq
  ON token_grants (organization_id, grant_key);
