BEGIN;
SET LOCAL row_security = off;
ALTER TABLE public."Chat" ADD COLUMN IF NOT EXISTS "privateSources" boolean NOT NULL DEFAULT false;

-- Only tools that read public data or display a plan can be included in shared history.
-- All unfamiliar tool/attachment representations are private until classified.
CREATE OR REPLACE FUNCTION public.chat_parts_need_privacy(parts jsonb, attachments jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(attachments, '[]'::jsonb) <> '[]'::jsonb
    OR jsonb_typeof(parts) IS DISTINCT FROM 'array'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(parts) = 'array' THEN parts ELSE '[]'::jsonb END) p
      WHERE p->>'type' IN ('file', 'image', 'source-document', 'data-textDelta', 'data-sheetDelta',
         'data-codeDelta', 'data-imageDelta', 'data-suggestion', 'data-appendMessage')
        OR coalesce(p->>'text', '') ~* '/api/(files/|document[?]|workspace/(knowledge|documents)/)'
        OR coalesce(p->>'url', '') ~* '/api/(files/|document[?]|workspace/(knowledge|documents)/)'
        OR (p->>'type' IN ('tool-call','tool-result','tool-invocation','dynamic-tool') AND
            coalesce(p->>'toolName', p->'toolInvocation'->>'toolName', '') NOT IN
              ('getWeather','searchWeb','readUrl','listConnectorMatrix','showTaskProgress'))
        OR (p->>'type' LIKE 'tool-%' AND p->>'type' NOT IN ('tool-call','tool-result','tool-invocation') AND
            substring(p->>'type' FROM 6) NOT IN ('getWeather','searchWeb','readUrl','listConnectorMatrix','showTaskProgress'))
        OR (p->>'type' = 'data-run-report' AND EXISTS (SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(p->'data'->'executions')='array' THEN p->'data'->'executions' ELSE '[]'::jsonb END) e
            WHERE coalesce(e->>'tool','') NOT IN ('getWeather','searchWeb','readUrl','listConnectorMatrix','showTaskProgress')))
    )
$$;

UPDATE public."Chat" c SET visibility = 'private', "privateSources" = true
WHERE EXISTS (SELECT 1 FROM public."Message_v2" m WHERE m."chatId" = c.id
  AND public.chat_parts_need_privacy(m.parts::jsonb, m.attachments::jsonb))
AND (NOT c."privateSources" OR c.visibility <> 'private');

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public."Chat"'::regclass AND conname = 'private_sources_visibility') THEN
    ALTER TABLE public."Chat" ADD CONSTRAINT private_sources_visibility CHECK (NOT "privateSources" OR visibility = 'private');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.keep_chat_sources_private() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF (OLD."privateSources" AND NOT NEW."privateSources") OR (NEW."privateSources" AND NEW.visibility <> 'private') THEN
    RAISE EXCEPTION 'private_chat_required';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chat_sources_private ON public."Chat";
CREATE TRIGGER chat_sources_private BEFORE UPDATE OF visibility, "privateSources" ON public."Chat"
  FOR EACH ROW EXECUTE FUNCTION public.keep_chat_sources_private();

CREATE OR REPLACE FUNCTION public.protect_private_chat_message() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF public.chat_parts_need_privacy(NEW.parts::jsonb, NEW.attachments::jsonb) THEN
    UPDATE public."Chat" SET "privateSources" = true WHERE id = NEW."chatId" AND visibility = 'private';
    IF NOT FOUND THEN RAISE EXCEPTION 'private_chat_required'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_private_message ON public."Message_v2";
CREATE TRIGGER protect_private_message BEFORE INSERT OR UPDATE OF parts, attachments, "chatId" ON public."Message_v2"
  FOR EACH ROW EXECUTE FUNCTION public.protect_private_chat_message();
COMMIT;
