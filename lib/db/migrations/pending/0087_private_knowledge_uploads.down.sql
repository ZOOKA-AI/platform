BEGIN;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF to_regclass('public."WorkspaceKnowledgeUpload"') IS NOT NULL THEN
    LOCK TABLE public."WorkspaceKnowledgeUpload" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public."WorkspaceKnowledgeUpload") THEN
      RAISE EXCEPTION 'forward_only: "WorkspaceKnowledgeUpload" holds rows; rollback refused to discard them';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS public."WorkspaceKnowledgeUpload";
COMMIT;
