-- 0076: one place to hold a platform-wide switch.
--
-- The command center needs an emergency stop that actually stops something. Until now there was
-- nowhere to record "the platform is paused", so the button had nothing to write and nothing to
-- read; the only alternative was a boolean in code, which needs a deploy to flip during an incident.
--
-- One narrow table: key, value, who changed it, when. No customer data, no secrets.
-- Idempotent. Reverse: 0076_platform_flag.down.sql (drops the table and its rows).
CREATE TABLE IF NOT EXISTS "PlatformFlag" (
  "key" varchar(64) PRIMARY KEY NOT NULL,
  "value" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "note" text,
  "updatedBy" uuid REFERENCES "User"("id") ON DELETE SET NULL,
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

-- Keeps a newest-first read of the switches cheap.
CREATE INDEX IF NOT EXISTS "PlatformFlag_updatedAt_idx" ON "PlatformFlag" ("updatedAt");

-- Same pattern as PhoneOtp (0056) and the support tables (0072/0073): RLS on with no policy,
-- and Supabase's default anon/authenticated grants removed, so only the server-side bootstrap
-- connection can read or flip the switch. Without this the stop could be toggled through the
-- REST API by anyone holding the public anon key.
ALTER TABLE "PlatformFlag" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public."PlatformFlag" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public."PlatformFlag" FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engineer_ro') THEN
    EXECUTE 'REVOKE ALL ON public."PlatformFlag" FROM engineer_ro';
  END IF;
END $$;
