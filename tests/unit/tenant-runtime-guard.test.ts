import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  closeTenantClient,
  runInTenantTransaction,
  tenantRuntimeUrl,
} from "@/lib/db/tenant-client";

/**
 * The tenant connection is the one place a wrong value fails silently: pointed at the owner role
 * it still answers every query, just without isolation. These guards make each mistake loud.
 */

const saved = { ...process.env };
afterEach(async () => {
  await closeTenantClient();
  process.env = { ...saved };
});

describe("which URL the tenant connection may use", () => {
  it("refuses a production project unless the owner approved the cutover", () => {
    process.env.VERCEL_ENV = "production";
    process.env.DATABASE_URL =
      "postgresql://zooka_app@db.krzfrsaquvmwctsajhlm.supabase.co:5432/postgres";
    delete process.env.POSTGRES_URL;
    process.env.DATABASE_URL_TENANT =
      "postgresql://zooka_runtime.krzfrsaquvmwctsajhlm@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres";
    delete process.env.TENANT_RUNTIME_PRODUCTION_APPROVED;
    expect(() => tenantRuntimeUrl()).toThrow(/production project/);

    process.env.TENANT_RUNTIME_PRODUCTION_APPROVED = "true";
    expect(() => tenantRuntimeUrl()).toThrow(/production project/);

    process.env.TENANT_RUNTIME_PRODUCTION_APPROVED = "yes";
    expect(tenantRuntimeUrl()).toBe(process.env.DATABASE_URL_TENANT);
  });

  it("still refuses the primary connection itself, approval or not", () => {
    process.env.DATABASE_URL = "postgresql://owner@db.example/primary";
    process.env.DATABASE_URL_TENANT = "postgresql://owner@db.example/primary";
    process.env.TENANT_RUNTIME_PRODUCTION_APPROVED = "yes";
    expect(() => tenantRuntimeUrl()).toThrow(/primary connection/);
  });

  it("allows the isolated Preview but never lets production approval cross environments", () => {
    process.env.VERCEL_ENV = "preview";
    process.env.DATABASE_URL =
      "postgresql://zooka_app@db.bylfizytgayoefuyliix.supabase.co:5432/postgres";
    delete process.env.POSTGRES_URL;
    process.env.DATABASE_URL_TENANT =
      "postgresql://zooka_runtime@db.bylfizytgayoefuyliix.supabase.co:5432/postgres";
    delete process.env.TENANT_RUNTIME_PRODUCTION_APPROVED;
    expect(tenantRuntimeUrl()).toBe(process.env.DATABASE_URL_TENANT);

    process.env.TENANT_RUNTIME_PRODUCTION_APPROVED = "yes";
    process.env.DATABASE_URL_TENANT =
      "postgresql://zooka_runtime@db.krzfrsaquvmwctsajhlm.supabase.co:5432/postgres";
    expect(() => tenantRuntimeUrl()).toThrow(/wrong_environment/);
  });
});

// Needs a real PostgreSQL where ZOOKA_TEST_PG_ADMIN is a privileged role (the gate's `ci` user).
const admin = process.env.ZOOKA_TEST_PG_ADMIN;

describe.skipIf(!admin)(
  "the tenant connection refuses a role that bypasses RLS",
  () => {
    it("fails loudly when DATABASE_URL_TENANT points at a privileged role", async () => {
      // Same server and role as the admin URL, spelled differently so it is not caught as
      // "the primary connection": only the role check can stop it.
      process.env.DATABASE_URL = admin;
      process.env.DATABASE_URL_TENANT = (admin as string).replace(
        "127.0.0.1",
        "localhost"
      );
      await expect(
        runInTenantTransaction(
          {
            organizationId: "0d1a7c3e-1111-4a11-8a11-000000000a01",
            userId: null,
          },
          async () => "ran"
        )
      ).rejects.toThrow(/bypasses row level security/);
    });

    it("accepts the restricted runtime role", async () => {
      const runtime = process.env.ZOOKA_TEST_PG_RUNTIME;
      if (!runtime) {
        return;
      }
      process.env.DATABASE_URL = admin;
      process.env.DATABASE_URL_TENANT = runtime;
      await expect(
        runInTenantTransaction(
          {
            organizationId: "0d1a7c3e-1111-4a11-8a11-000000000a01",
            userId: null,
          },
          async () => "ran"
        )
      ).resolves.toBe("ran");
    });
  }
);
