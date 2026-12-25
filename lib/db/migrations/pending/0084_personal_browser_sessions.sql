-- Personal browser pages and screenshots belong only to their authenticated
-- owner, including when that owner is a normal workspace member. Existing
-- ownerId values are never rewritten: agent/ambiguous legacy sessions stay
-- stored and cannot be adopted by a workspace administrator.

CREATE INDEX IF NOT EXISTS "BrowserSession_org_owner_created_idx"
  ON "BrowserSession" ("organizationId", "ownerId", "createdAt");

ALTER TABLE "BrowserSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BrowserSession" FORCE ROW LEVEL SECURITY;
ALTER TABLE "BrowserEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BrowserEvent" FORCE ROW LEVEL SECURITY;
ALTER TABLE "BrowserEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BrowserEvidence" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "BrowserSession_personal_owner" ON "BrowserSession";
CREATE POLICY "BrowserSession_personal_owner" ON "BrowserSession" AS RESTRICTIVE FOR ALL
USING (
  "organizationId" = nullif(current_setting('app.organization_id', true), '')
  AND "ownerId" = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (SELECT 1 FROM "OrganizationMember" m
    WHERE m."organizationId"::text = "BrowserSession"."organizationId"
      AND m."userId"::text = "BrowserSession"."ownerId")
  AND ("taskId" IS NULL OR EXISTS (SELECT 1 FROM "AgentTask" t
    WHERE t.id = "BrowserSession"."taskId"
      AND t."organizationId" = "BrowserSession"."organizationId"
      AND t."actorUserId"::text = "BrowserSession"."ownerId"))
)
WITH CHECK (
  "organizationId" = nullif(current_setting('app.organization_id', true), '')
  AND "ownerId" = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (SELECT 1 FROM "OrganizationMember" m
    WHERE m."organizationId"::text = "BrowserSession"."organizationId"
      AND m."userId"::text = "BrowserSession"."ownerId")
  AND ("taskId" IS NULL OR EXISTS (SELECT 1 FROM "AgentTask" t
    WHERE t.id = "BrowserSession"."taskId"
      AND t."organizationId" = "BrowserSession"."organizationId"
      AND t."actorUserId"::text = "BrowserSession"."ownerId"))
);

DROP POLICY IF EXISTS "BrowserEvent_personal_owner" ON "BrowserEvent";
CREATE POLICY "BrowserEvent_personal_owner" ON "BrowserEvent" AS RESTRICTIVE FOR ALL
USING (EXISTS (SELECT 1 FROM "BrowserSession" s
  WHERE s.id = "BrowserEvent"."sessionId"
    AND s."organizationId" = "BrowserEvent"."organizationId"))
WITH CHECK (EXISTS (SELECT 1 FROM "BrowserSession" s
  WHERE s.id = "BrowserEvent"."sessionId"
    AND s."organizationId" = "BrowserEvent"."organizationId"));

DROP POLICY IF EXISTS "BrowserEvidence_personal_owner" ON "BrowserEvidence";
CREATE POLICY "BrowserEvidence_personal_owner" ON "BrowserEvidence" AS RESTRICTIVE FOR ALL
USING (EXISTS (SELECT 1 FROM "BrowserSession" s
  WHERE s.id = "BrowserEvidence"."sessionId"
    AND s."organizationId" = "BrowserEvidence"."organizationId"))
WITH CHECK (EXISTS (SELECT 1 FROM "BrowserSession" s
  WHERE s.id = "BrowserEvidence"."sessionId"
    AND s."organizationId" = "BrowserEvidence"."organizationId"));

-- Existing app/runtime grants are preserved. Browser data is never a direct
-- anonymous or Supabase-authenticated table API, regardless of default grants.
REVOKE ALL ON "BrowserSession", "BrowserEvent", "BrowserEvidence" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "BrowserSession", "BrowserEvent", "BrowserEvidence" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "BrowserSession", "BrowserEvent", "BrowserEvidence" FROM authenticated;
  END IF;
END $$;
