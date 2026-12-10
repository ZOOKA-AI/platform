BEGIN;

CREATE TABLE IF NOT EXISTS public."WorkspaceKnowledgeUpload" (
  id uuid PRIMARY KEY,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  title varchar(100) NOT NULL,
  "contentType" text NOT NULL CHECK ("contentType" IN ('text/markdown', 'text/plain')),
  content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 65536),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY ("organizationId", "userId") REFERENCES public."OrganizationMember" ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "WorkspaceKnowledgeUpload_owner_created_idx"
  ON public."WorkspaceKnowledgeUpload" ("organizationId", "userId", "createdAt" DESC, id DESC);

ALTER TABLE public."WorkspaceKnowledgeUpload" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."WorkspaceKnowledgeUpload" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."WorkspaceKnowledgeUpload" FROM PUBLIC;
DO $$
DECLARE grantee_name text;
BEGIN
  FOR grantee_name IN
    SELECT DISTINCT r.rolname FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
    WHERE c.oid = 'public."WorkspaceKnowledgeUpload"'::regclass AND a.grantee <> c.relowner
  LOOP
    EXECUTE format('REVOKE ALL ON public."WorkspaceKnowledgeUpload" FROM %I', grantee_name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zooka_runtime' AND NOT rolsuper AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'restricted runtime role required for private knowledge';
  END IF;
END $$;
DROP POLICY IF EXISTS private_upload_owner ON public."WorkspaceKnowledgeUpload";
CREATE POLICY private_upload_owner ON public."WorkspaceKnowledgeUpload" TO zooka_runtime USING (
  "organizationId" = nullif(current_setting('app.organization_id', true), '')::uuid
  AND "userId" = nullif(current_setting('app.user_id', true), '')::uuid
  AND "userId" = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
) WITH CHECK (
  "organizationId" = nullif(current_setting('app.organization_id', true), '')::uuid
  AND "userId" = nullif(current_setting('app.user_id', true), '')::uuid
  AND "userId" = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
);
GRANT SELECT, DELETE, INSERT (id, "organizationId", "userId", title, "contentType", content),
  UPDATE (content) ON public."WorkspaceKnowledgeUpload" TO zooka_runtime;
COMMIT;
