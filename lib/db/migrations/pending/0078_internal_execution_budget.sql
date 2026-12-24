-- Finance-only admission for internal product runs; money is stored in USD micro-units.
CREATE TABLE IF NOT EXISTS public."InternalExecutionBudget" (
  "operationId" uuid PRIMARY KEY,
  "month" date NOT NULL,
  "service" text NOT NULL CHECK ("service" IN ('computer', 'live')),
  "maxDurationMs" integer NOT NULL CHECK ("maxDurationMs" BETWEEN 1 AND 3600000),
  "reservedMicros" bigint NOT NULL CHECK ("reservedMicros" BETWEEN 1 AND 50000000),
  "actualMicros" bigint CHECK ("actualMicros" BETWEEN 0 AND "reservedMicros"),
  "dispatchStartedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS "InternalExecutionBudget_month_idx"
  ON public."InternalExecutionBudget" ("month");
ALTER TABLE public."InternalExecutionBudget" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."InternalExecutionBudget" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public."InternalExecutionBudget" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public."InternalExecutionBudget" FROM authenticated;
  END IF;
END $$;

-- Provision login credentials separately and only in trusted server environments.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_finance') THEN
    CREATE ROLE zooka_finance NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_runtime') THEN
    REVOKE ALL ON public."InternalExecutionBudget" FROM zooka_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_app') THEN
    REVOKE ALL ON public."InternalExecutionBudget" FROM zooka_app;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO zooka_finance;
GRANT SELECT, INSERT ON public."InternalExecutionBudget" TO zooka_finance;
GRANT UPDATE ("actualMicros", "dispatchStartedAt")
  ON public."InternalExecutionBudget" TO zooka_finance;

DROP POLICY IF EXISTS "internal_budget_finance" ON public."InternalExecutionBudget";
CREATE POLICY "internal_budget_finance" ON public."InternalExecutionBudget"
  TO zooka_finance USING (true) WITH CHECK (true);

ALTER TABLE public."InternalExecutionBudget"
  ADD COLUMN IF NOT EXISTS "liveDeadlineAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "liveCallId" text,
  ADD COLUMN IF NOT EXISTS "liveEndedAt" timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS "InternalExecutionBudget_live_call_idx"
  ON public."InternalExecutionBudget" ("liveCallId") WHERE "liveCallId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "InternalExecutionBudget_live_deadline_idx"
  ON public."InternalExecutionBudget" ("liveDeadlineAt")
  WHERE "liveCallId" IS NOT NULL AND "liveEndedAt" IS NULL;
GRANT UPDATE ("liveDeadlineAt", "liveCallId", "liveEndedAt")
  ON public."InternalExecutionBudget" TO zooka_finance;
