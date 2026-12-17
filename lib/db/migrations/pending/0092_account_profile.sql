CREATE TABLE public.account_profile (
  user_id uuid PRIMARY KEY REFERENCES public."User"(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (length(display_name) <= 60),
  photo text NOT NULL CHECK (length(photo) <= 48000)
);
ALTER TABLE public.account_profile ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_profile FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.account_profile FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.account_profile FROM authenticated;
  END IF;
END $$;
