-- EU-only PG17 acceptance. All synthetic writes roll back, even on success.
-- Execute as the management role against bylfizytgayoefuyliix, never via a
-- tenant credential or against a production project. No customer data read.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,extensions,pg_catalog;
-- Hosted PostgreSQL grants the creator ADMIN without SET. The management role
-- already administers this role; enable SET solely inside this transaction.
-- ROLLBACK restores the prior membership, including SET FALSE.
DO $check$ BEGIN
  EXECUTE format('GRANT zooka_runtime TO %I WITH SET TRUE',current_user);
END $check$;
DO $check$ BEGIN
  IF to_regclass('public.zooka_users') IS NULL THEN RAISE EXCEPTION 'Wrong project schema'; END IF;
  IF EXISTS(SELECT 1 FROM "User" WHERE id IN ('d7fc4d56-9a88-4d7c-9a93-006a00000001','d7fc4d56-9a88-4d7c-9a93-006a00000002'))
    OR EXISTS(SELECT 1 FROM "Organization" WHERE id IN ('d7fc4d56-9a88-4d7c-9a93-006b00000001','d7fc4d56-9a88-4d7c-9a93-006b00000002'))
    OR EXISTS(SELECT 1 FROM "Chat" WHERE id IN ('d7fc4d56-9a88-4d7c-9a93-006c00000001','d7fc4d56-9a88-4d7c-9a93-006c00000002','d7fc4d56-9a88-4d7c-9a93-006c00000003')) THEN
    RAISE EXCEPTION 'Synthetic fixture collision; no changes made';
  END IF;
  IF has_table_privilege('zooka_runtime','public."AgentExecution"','DELETE') OR
     has_table_privilege('zooka_runtime','public."User"','INSERT') OR
     has_table_privilege('zooka_runtime','public."Account"','SELECT') THEN
    RAISE EXCEPTION 'Runtime grant boundary failed';
  END IF;
END $check$;
INSERT INTO "User"(id,email) VALUES
('d7fc4d56-9a88-4d7c-9a93-006a00000001','preview-isolation-a@example.invalid'),
('d7fc4d56-9a88-4d7c-9a93-006a00000002','preview-isolation-b@example.invalid');
INSERT INTO "Organization"(id,name) VALUES
('d7fc4d56-9a88-4d7c-9a93-006b00000001','Synthetic Preview A'),
('d7fc4d56-9a88-4d7c-9a93-006b00000002','Synthetic Preview B');
INSERT INTO "OrganizationMember"("organizationId","userId",role) VALUES
('d7fc4d56-9a88-4d7c-9a93-006b00000001','d7fc4d56-9a88-4d7c-9a93-006a00000001','owner'),
('d7fc4d56-9a88-4d7c-9a93-006b00000002','d7fc4d56-9a88-4d7c-9a93-006a00000002','owner');
INSERT INTO "Chat"(id,"createdAt",title,"userId","organizationId") VALUES
('d7fc4d56-9a88-4d7c-9a93-006c00000001',now(),'Synthetic A','d7fc4d56-9a88-4d7c-9a93-006a00000001','d7fc4d56-9a88-4d7c-9a93-006b00000001'),
('d7fc4d56-9a88-4d7c-9a93-006c00000002',now(),'Synthetic B','d7fc4d56-9a88-4d7c-9a93-006a00000002','d7fc4d56-9a88-4d7c-9a93-006b00000002');

SET LOCAL ROLE zooka_runtime;
SELECT set_config('app.organization_id','d7fc4d56-9a88-4d7c-9a93-006b00000001',true),
       set_config('app.user_id','d7fc4d56-9a88-4d7c-9a93-006a00000001',true),
       set_config('request.jwt.claim.sub','d7fc4d56-9a88-4d7c-9a93-006a00000001',true),
       set_config('request.jwt.claims','{"sub":"d7fc4d56-9a88-4d7c-9a93-006a00000001","role":"authenticated"}',true);
DO $check$ BEGIN
  IF (SELECT count(*) FROM "Chat" WHERE id='d7fc4d56-9a88-4d7c-9a93-006c00000001')<>1 OR
     (SELECT count(*) FROM "Chat" WHERE id='d7fc4d56-9a88-4d7c-9a93-006c00000002')<>0 THEN
    RAISE EXCEPTION 'Tenant A isolation failed';
  END IF;
END $check$;

SELECT set_config('app.organization_id','d7fc4d56-9a88-4d7c-9a93-006b00000002',true),
       set_config('app.user_id','d7fc4d56-9a88-4d7c-9a93-006a00000002',true),
       set_config('request.jwt.claim.sub','d7fc4d56-9a88-4d7c-9a93-006a00000002',true),
       set_config('request.jwt.claims','{"sub":"d7fc4d56-9a88-4d7c-9a93-006a00000002","role":"authenticated"}',true);
DO $check$ BEGIN
  IF (SELECT count(*) FROM "Chat" WHERE id='d7fc4d56-9a88-4d7c-9a93-006c00000002')<>1 OR
     (SELECT count(*) FROM "Chat" WHERE id='d7fc4d56-9a88-4d7c-9a93-006c00000001')<>0 THEN
    RAISE EXCEPTION 'Tenant B isolation failed';
  END IF;
END $check$;

-- Forge organization B while preserving authenticated subject A.
SELECT set_config('app.user_id','d7fc4d56-9a88-4d7c-9a93-006a00000001',true),
       set_config('request.jwt.claim.sub','d7fc4d56-9a88-4d7c-9a93-006a00000001',true),
       set_config('request.jwt.claims','{"sub":"d7fc4d56-9a88-4d7c-9a93-006a00000001","role":"authenticated"}',true);
DO $check$ BEGIN
  IF EXISTS(SELECT 1 FROM "Chat" WHERE id='d7fc4d56-9a88-4d7c-9a93-006c00000002') THEN
    RAISE EXCEPTION 'Forged organization exposed foreign Chat';
  END IF;
  BEGIN
    INSERT INTO "Chat"(id,"createdAt",title,"userId","organizationId") VALUES
    ('d7fc4d56-9a88-4d7c-9a93-006c00000003',now(),'Forbidden synthetic insert','d7fc4d56-9a88-4d7c-9a93-006a00000001','d7fc4d56-9a88-4d7c-9a93-006b00000002');
    RAISE EXCEPTION 'Foreign insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $check$;

SELECT set_config('app.organization_id','',true),set_config('app.user_id','',true),
       set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true);
DO $check$ BEGIN
  IF EXISTS(SELECT 1 FROM "Chat" WHERE id IN ('d7fc4d56-9a88-4d7c-9a93-006c00000001','d7fc4d56-9a88-4d7c-9a93-006c00000002')) THEN
    RAISE EXCEPTION 'Missing tenant context exposed Chat';
  END IF;
END $check$;
RESET ROLE;
ROLLBACK;
SELECT jsonb_build_object('ok',true,'test','tenant acceptance','synthetic_rows_persisted',false,
 'checks',jsonb_build_array('runtime grant boundary','A sees only A','B sees only B','forged foreign read denied','foreign insert denied','missing context closed')) AS result;
