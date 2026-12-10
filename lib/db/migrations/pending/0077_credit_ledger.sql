-- 0077: ZOOKA Credits — an append-only ledger for credits a workspace buys.
--
-- Owner decision 2026-12-03: purchased credits are separate from the monthly plan allowance
-- (token_wallets, which renewal replaces). Every movement is one row: topup (+), spend (-),
-- hold (-) / release (+) around a running job, settle (0, closes a hold once), refund (-, or 0
-- when nothing is left to take back, so the refund is still recorded once), adjust (±, admin,
-- audited). The balance is the sum. Each row carries a UNIQUE idempotency key, so a retried
-- webhook or request cannot add or take credits twice. No customer content is stored.
-- Idempotent. Reverse: 0077_credit_ledger.down.sql (refuses while rows exist).
CREATE TABLE IF NOT EXISTS "CreditLedger" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL CHECK ("kind" IN ('topup', 'spend', 'hold', 'release', 'settle', 'refund', 'adjust')),
  "credits" bigint NOT NULL,
  "idempotencyKey" varchar(200) NOT NULL,
  "reference" varchar(200),
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "createdBy" uuid REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "CreditLedger_sign_by_kind" CHECK (
    ("kind" IN ('topup', 'release') AND "credits" > 0) OR
    ("kind" IN ('spend', 'hold') AND "credits" < 0) OR
    ("kind" = 'refund' AND "credits" <= 0) OR
    ("kind" = 'settle' AND "credits" = 0) OR
    ("kind" = 'adjust' AND "credits" <> 0)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "CreditLedger_idempotencyKey_key" ON "CreditLedger" ("idempotencyKey");
CREATE INDEX IF NOT EXISTS "CreditLedger_org_createdAt_idx" ON "CreditLedger" ("organizationId", "createdAt");

-- Same pattern as 0072/0073/0076: RLS on with no policy; Supabase's default grants removed, so
-- only the server's bootstrap connection reads or writes balances.
ALTER TABLE "CreditLedger" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public."CreditLedger" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public."CreditLedger" FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engineer_ro') THEN
    EXECUTE 'REVOKE ALL ON public."CreditLedger" FROM engineer_ro';
  END IF;
END $$;
