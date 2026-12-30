-- Account-owned business records. An authorized importer populates the service,
-- slot and commercial records for an existing workspace member. This migration
-- adds no sample data. Importers must supply the intended route scope explicitly. Customer invoices are independent of ZOOKA Stripe billing.
CREATE TABLE IF NOT EXISTS public."WorkspaceAccountService" (
  "routeScope" text NOT NULL CHECK ("routeScope" IN ('/', '/orphansservice')),
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY ("routeScope", "organizationId", "userId", id),
  FOREIGN KEY ("organizationId", "userId") REFERENCES public."OrganizationMember" ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public."WorkspaceAccountSlot" (
  "routeScope" text NOT NULL CHECK ("routeScope" IN ('/', '/orphansservice')),
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  "serviceId" uuid NOT NULL,
  "startsAt" timestamptz(3) NOT NULL,
  "endsAt" timestamptz(3) NOT NULL,
  available boolean NOT NULL DEFAULT true,
  CHECK ("endsAt" > "startsAt"),
  PRIMARY KEY ("routeScope", "organizationId", "userId", id),
  FOREIGN KEY ("routeScope", "organizationId", "userId", "serviceId")
    REFERENCES public."WorkspaceAccountService" ON DELETE CASCADE,
  UNIQUE ("routeScope", "organizationId", "userId", "serviceId", "startsAt")
);

CREATE TABLE IF NOT EXISTS public."WorkspaceAccountBooking" (
  "routeScope" text NOT NULL CHECK ("routeScope" IN ('/', '/orphansservice')),
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  "slotId" uuid NOT NULL,
  PRIMARY KEY ("routeScope", "organizationId", "userId", id),
  FOREIGN KEY ("organizationId", "userId") REFERENCES public."OrganizationMember" ON DELETE CASCADE,
  FOREIGN KEY ("routeScope", "organizationId", "userId", "slotId") REFERENCES public."WorkspaceAccountSlot" DEFERRABLE INITIALLY DEFERRED,
  UNIQUE ("routeScope", "organizationId", "userId", "slotId")
);

CREATE TABLE IF NOT EXISTS public."WorkspaceAccountBookingReceipt" (
  "routeScope" text NOT NULL CHECK ("routeScope" IN ('/', '/orphansservice')),
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "requestKey" varchar(256) NOT NULL,
  fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  PRIMARY KEY ("routeScope", "organizationId", "userId", "requestKey"),
  FOREIGN KEY ("organizationId", "userId") REFERENCES public."OrganizationMember" ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public."WorkspaceAccountCommercialRecord" (
  "routeScope" text NOT NULL CHECK ("routeScope" IN ('/', '/orphansservice')),
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('orders', 'invoices')),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  reference varchar(120) NOT NULL,
  status varchar(40) NOT NULL,
  "amountMinor" integer NOT NULL CHECK ("amountMinor" >= 0),
  currency varchar(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("routeScope", "organizationId", "userId", kind, id),
  FOREIGN KEY ("organizationId", "userId") REFERENCES public."OrganizationMember" ON DELETE CASCADE
);

DO $policies$
DECLARE
  relation text;
  role_name text;
  subject constant text := '"routeScope" = current_setting(''app.route_scope'', true)
    AND "organizationId" = nullif(current_setting(''app.organization_id'', true), '''')::uuid
    AND "userId" = nullif(current_setting(''app.user_id'', true), '''')::uuid
    AND "userId" = nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid
    AND EXISTS (SELECT 1 FROM public."OrganizationMember" m
      WHERE m."organizationId" = nullif(current_setting(''app.organization_id'', true), '''')::uuid
        AND m."userId" = nullif(current_setting(''app.user_id'', true), '''')::uuid)';
BEGIN
  FOREACH relation IN ARRAY ARRAY['WorkspaceAccountService', 'WorkspaceAccountSlot', 'WorkspaceAccountBooking',
                                   'WorkspaceAccountBookingReceipt', 'WorkspaceAccountCommercialRecord'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', relation);
    FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN
        ('anon', 'authenticated', 'service_role', 'zooka_app', 'zooka_service', 'zooka_platform', 'zooka_primary', 'zooka_runtime') LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', relation, role_name);
    END LOOP;
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO zooka_runtime', relation);
    EXECUTE format('DROP POLICY IF EXISTS account_records_owner ON public.%I', relation);
    EXECUTE format('CREATE POLICY account_records_owner ON public.%I TO zooka_runtime USING (%s) WITH CHECK (%s)',
                   relation, subject, subject);
  END LOOP;
END
$policies$;
GRANT INSERT ("routeScope","organizationId","userId","slotId"), UPDATE ("slotId") ON public."WorkspaceAccountBooking" TO zooka_runtime;
GRANT INSERT ("routeScope","organizationId","userId","requestKey",fingerprint,result) ON public."WorkspaceAccountBookingReceipt" TO zooka_runtime;

-- Apply the same transaction lock to catalogue maintenance as to the booking
-- action. An importer cannot close or change a slot halfway through a booking.
CREATE OR REPLACE FUNCTION public.workspace_account_lock_catalog() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  account text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    account := OLD."routeScope" || ':' || OLD."organizationId"::text || ':' || OLD."userId"::text;
  ELSE
    IF TG_OP = 'UPDATE' AND (OLD."routeScope", OLD."organizationId", OLD."userId", OLD.id) IS DISTINCT FROM (NEW."routeScope", NEW."organizationId", NEW."userId", NEW.id) THEN
      RAISE EXCEPTION 'account_catalog_identity_is_immutable';
    END IF;
    account := NEW."routeScope" || ':' || NEW."organizationId"::text || ':' || NEW."userId"::text;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('workspace-booking:' || account, 0));
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME = 'WorkspaceAccountSlot' AND TG_OP = 'UPDATE' THEN
    IF (OLD."serviceId", OLD."startsAt", OLD."endsAt") IS DISTINCT FROM (NEW."serviceId", NEW."startsAt", NEW."endsAt")
      AND EXISTS (SELECT 1 FROM public."WorkspaceAccountBooking" b WHERE b."routeScope" = OLD."routeScope" AND b."organizationId" = OLD."organizationId"
        AND b."userId" = OLD."userId" AND b."slotId" = OLD.id) THEN
      RAISE EXCEPTION 'confirmed_booking_slot_is_immutable';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.workspace_account_lock_catalog() FROM PUBLIC;
DROP TRIGGER IF EXISTS account_catalog_lock ON public."WorkspaceAccountSlot";
CREATE TRIGGER account_catalog_lock BEFORE INSERT OR UPDATE OR DELETE ON public."WorkspaceAccountSlot"
  FOR EACH ROW EXECUTE FUNCTION public.workspace_account_lock_catalog();
DROP TRIGGER IF EXISTS account_catalog_lock ON public."WorkspaceAccountService";
CREATE TRIGGER account_catalog_lock BEFORE INSERT OR UPDATE OR DELETE ON public."WorkspaceAccountService"
  FOR EACH ROW EXECUTE FUNCTION public.workspace_account_lock_catalog();
