BEGIN;
SET LOCAL row_security = off;
-- Dropping the privacy fence would make saved responses shareable. Refuse while any remain.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public."Chat" WHERE "privateSources") THEN
    RAISE EXCEPTION 'private conversations require the privacy fence';
  END IF;
END $$;
DROP TRIGGER IF EXISTS protect_private_message ON public."Message_v2";
DROP TRIGGER IF EXISTS chat_sources_private ON public."Chat";
DROP FUNCTION IF EXISTS public.protect_private_chat_message(), public.keep_chat_sources_private(), public.chat_parts_need_privacy(jsonb,jsonb);
ALTER TABLE public."Chat" DROP COLUMN IF EXISTS "privateSources";
COMMIT;
