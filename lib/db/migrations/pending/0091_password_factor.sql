-- Apply separately after review. Only the server bootstrap role may access this table.
-- Never drop an enrolled factor as part of rollback.
CREATE TABLE public.account_password_factor (
  user_id uuid PRIMARY KEY REFERENCES public."User"(id) ON DELETE CASCADE,
  envelope text NOT NULL,
  recovery_hash text NOT NULL,
  last_step bigint NOT NULL
);
ALTER TABLE public.account_password_factor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_password_factor FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.account_password_factor FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.account_password_factor FROM authenticated;
  END IF;
END $$;
