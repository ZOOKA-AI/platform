BEGIN;
SET LOCAL row_security = off;
-- Quiesce message writes and their privacy trigger before verifying that removing
-- the marker would preserve privacy for every remaining chat.
LOCK TABLE public."Message_v2", public."Chat" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public."Chat"'::regclass AND attname = 'privateSources' AND NOT attisdropped) THEN
    IF EXISTS (SELECT 1 FROM public."Chat" WHERE "privateSources") THEN
      RAISE EXCEPTION 'forward_only: private conversations require the privacy fence; rollback refused';
    END IF;
  END IF;
END $$;
DROP TRIGGER IF EXISTS protect_private_message ON public."Message_v2";
DROP TRIGGER IF EXISTS chat_sources_private ON public."Chat";
DROP FUNCTION IF EXISTS public.protect_private_chat_message(), public.keep_chat_sources_private(), public.chat_parts_need_privacy(jsonb,jsonb);
ALTER TABLE public."Chat" DROP COLUMN IF EXISTS "privateSources";
COMMIT;
