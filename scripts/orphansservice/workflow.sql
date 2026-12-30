-- Dedicated service database only. The provisioner creates the membership table and runtime role.
-- The operator must enable access for individual subjects. Runtime cannot edit authorizations.
CREATE TABLE IF NOT EXISTS public."OrphansWorkflowPolicy" (
  "organizationId" uuid PRIMARY KEY, stopped boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS public."OrphansWorkflowGrant" (
  "organizationId" uuid NOT NULL, "userId" uuid NOT NULL,
  "manageWorkflows" boolean NOT NULL DEFAULT false, "readMcp" boolean NOT NULL DEFAULT false,
  "validUntil" timestamptz NOT NULL, PRIMARY KEY ("organizationId","userId"),
  FOREIGN KEY ("organizationId","userId") REFERENCES public."OrganizationMember" ("organizationId","userId") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS public."OrphansWorkflowReceipt" (
  "organizationId" uuid NOT NULL, "userId" uuid NOT NULL,
  "externalId" text NOT NULL CHECK ("externalId" ~ '^[0-9a-f]{64}$'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  stage text NOT NULL CHECK (stage IN ('claimed','accepted')), "httpStatus" smallint,
  CHECK ((stage='claimed' AND "httpStatus" IS NULL) OR (stage='accepted' AND "httpStatus" IS NOT NULL AND "httpStatus" BETWEEN 200 AND 299)),
  PRIMARY KEY ("organizationId","externalId")
);
ALTER TABLE public."OrphansWorkflowPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrphansWorkflowPolicy" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OrphansWorkflowGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrphansWorkflowGrant" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OrphansWorkflowReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrphansWorkflowReceipt" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workflow_policy_read ON public."OrphansWorkflowPolicy";
CREATE POLICY workflow_policy_read ON public."OrphansWorkflowPolicy" FOR SELECT TO zooka_runtime USING (
  current_setting('app.route_scope',true)='/orphansservice'
  AND "organizationId"::text=current_setting('app.organization_id',true)
  AND current_setting('app.user_id',true)=current_setting('request.jwt.claim.sub',true)
  AND EXISTS (SELECT 1 FROM public."OrganizationMember" m
    WHERE m."organizationId"="OrphansWorkflowPolicy"."organizationId" AND m."userId"::text=current_setting('app.user_id',true))
);
DROP POLICY IF EXISTS workflow_grant_read ON public."OrphansWorkflowGrant";
CREATE POLICY workflow_grant_read ON public."OrphansWorkflowGrant" FOR SELECT TO zooka_runtime USING (
  current_setting('app.route_scope',true)='/orphansservice'
  AND "organizationId"::text=current_setting('app.organization_id',true)
  AND "userId"::text=current_setting('app.user_id',true) AND "userId"::text=current_setting('request.jwt.claim.sub',true)
  AND EXISTS (SELECT 1 FROM public."OrganizationMember" m
    WHERE m."organizationId"="OrphansWorkflowGrant"."organizationId" AND m."userId"="OrphansWorkflowGrant"."userId")
);
DROP POLICY IF EXISTS workflow_receipt ON public."OrphansWorkflowReceipt";
CREATE POLICY workflow_receipt ON public."OrphansWorkflowReceipt" TO zooka_runtime USING (
  current_setting('app.route_scope',true)='/orphansservice'
  AND "organizationId"::text=current_setting('app.organization_id',true)
  AND "userId"::text=current_setting('app.user_id',true) AND "userId"::text=current_setting('request.jwt.claim.sub',true)
  AND EXISTS (SELECT 1 FROM public."OrphansWorkflowGrant" g JOIN public."OrphansWorkflowPolicy" p USING ("organizationId")
    JOIN public."OrganizationMember" m USING ("organizationId","userId")
    WHERE g."organizationId"="OrphansWorkflowReceipt"."organizationId" AND g."userId"="OrphansWorkflowReceipt"."userId"
    AND g."manageWorkflows" AND g."validUntil">now() AND NOT p.stopped)
);
REVOKE ALL ON public."OrphansWorkflowPolicy",public."OrphansWorkflowGrant",public."OrphansWorkflowReceipt" FROM PUBLIC,zooka_runtime;
GRANT SELECT ON public."OrphansWorkflowPolicy",public."OrphansWorkflowGrant",public."OrphansWorkflowReceipt" TO zooka_runtime;
GRANT INSERT ("organizationId","userId","externalId",fingerprint,stage) ON public."OrphansWorkflowReceipt" TO zooka_runtime;
GRANT UPDATE (stage,"httpStatus") ON public."OrphansWorkflowReceipt" TO zooka_runtime;
DO $revoke$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=api_role) THEN
      EXECUTE format('REVOKE ALL ON public."OrphansWorkflowPolicy",public."OrphansWorkflowGrant",public."OrphansWorkflowReceipt" FROM %I',api_role);
    END IF;
  END LOOP;
END $revoke$;
