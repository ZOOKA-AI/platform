-- Rollback for 0080. Restoring global uniqueness fails once two workspaces hold
-- the same grant_key text, which is expected after 0080; de-duplicate first.
DROP INDEX IF EXISTS token_grants_org_grant_key_uniq;
ALTER TABLE token_grants ADD CONSTRAINT token_grants_grant_key_key UNIQUE (grant_key);
