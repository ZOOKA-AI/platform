-- Defence in depth found by the 2026-11-30 production audit (#344).
-- The app never uses Supabase's REST roles (no supabase-js, no anon key in the app),
-- but Supabase default privileges granted anon/authenticated full rights on these
-- tables. RLS already denies them on the support tables; this removes the grants too.
-- Non-destructive and reversible (GRANT restores it). No data is touched.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['WebhookRateBucket', 'SupportConversation', 'SupportMessage'] LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
      END IF;
    END IF;
  END LOOP;
  IF to_regclass('public."WebhookRateBucket"') IS NOT NULL THEN
    ALTER TABLE public."WebhookRateBucket" ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
