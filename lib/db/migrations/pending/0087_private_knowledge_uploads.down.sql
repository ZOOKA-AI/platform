BEGIN;
SET LOCAL row_security = off;
-- Never discard live uploads during a rollback.
DO $$
BEGIN
  IF to_regclass('public."WorkspaceKnowledgeUpload"') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public."WorkspaceKnowledgeUpload") THEN
      RAISE EXCEPTION 'archive private knowledge uploads before rollback';
    END IF;
    DROP TABLE public."WorkspaceKnowledgeUpload";
  END IF;
END $$;
COMMIT;
