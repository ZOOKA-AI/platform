import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SUPABASE_ROOT_CA } from "@/lib/db/tls-options.mjs";

const connect = vi.hoisted(() => vi.fn());
vi.mock("postgres", () => ({ default: connect }));

const previewUrl =
  "postgresql://zooka_app:synthetic@db.bylfizytgayoefuyliix.supabase.co:5432/postgres";
const productionUrl =
  "postgresql://zooka_app:synthetic@db.krzfrsaquvmwctsajhlm.supabase.co:5432/postgres";

beforeEach(() => {
  vi.resetModules();
  connect.mockClear();
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("DATABASE_URL", productionUrl);
  vi.stubEnv("POSTGRES_URL", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("refuses the shared query client before opening a cross-environment connection", async () => {
  await expect(import("@/lib/db/queries")).rejects.toThrow(/wrong_environment/);
  expect(connect).not.toHaveBeenCalled();
});

it("refuses standalone projects, wallets and credits before opening a connection", async () => {
  const { listProjects } = await import("@/lib/db/projects");
  const { readWallet } = await import("@/lib/db/token-wallets");
  const { creditBalance, useCreditsDatabase } = await import(
    "@/lib/saas/credits"
  );
  await expect(listProjects("synthetic-workspace")).rejects.toThrow(
    /wrong_environment/
  );
  await expect(readWallet("synthetic-workspace")).rejects.toThrow(
    /wrong_environment/
  );
  await expect(creditBalance("synthetic-workspace")).rejects.toThrow(
    /wrong_environment/
  );
  expect(() => useCreditsDatabase(productionUrl)).toThrow(/wrong_environment/);
  expect(connect).not.toHaveBeenCalled();
});

it("keeps the public blog's safe empty fallback without querying the wrong database", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { getPublishedPost } = await import("@/lib/blog/store");
  await expect(getPublishedPost("synthetic-post")).resolves.toBeNull();
  expect(connect).not.toHaveBeenCalled();
  expect(String(logged.mock.calls[0])).not.toMatch(/synthetic@|supabase\.co/);
});

it("refuses the bootstrap connection even when the primary is correctly isolated", async () => {
  vi.stubEnv("DATABASE_URL", previewUrl);
  vi.stubEnv("DATABASE_URL_SERVICE", productionUrl);
  const { serviceDb } = await import("@/lib/db/service-client");
  expect(() => serviceDb()).toThrow(
    /database_binding_service_wrong_environment/
  );
  expect(connect).not.toHaveBeenCalled();
});

it("refuses a cross-environment backup before opening a database or exporting rows", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubEnv("DATABASE_URL", previewUrl);
  vi.stubEnv("DATABASE_URL_SERVICE", productionUrl);
  vi.stubEnv("BACKUP_TOKEN", "synthetic-backup-token");
  const { GET } = await import("@/app/api/admin/backup/route");
  const response = await GET(
    new Request("https://preview.example.test/api/admin/backup", {
      headers: { "x-backup-token": "synthetic-backup-token" },
    })
  );
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ error: "db_binding_invalid" });
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(connect).not.toHaveBeenCalled();
});

it("passes verified Supabase TLS to every independent application client", async () => {
  const primary = `${previewUrl}?sslmode=verify-full`;
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("DATABASE_URL", primary);
  vi.stubEnv(
    "DATABASE_URL_SERVICE",
    primary.replace("zooka_app", "zooka_service")
  );
  vi.stubEnv(
    "DATABASE_URL_TENANT",
    primary.replace("zooka_app", "zooka_runtime")
  );
  vi.stubEnv(
    "DATABASE_URL_PLATFORM",
    primary.replace("zooka_app", "zooka_platform")
  );
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  vi.stubEnv("BACKUP_TOKEN", "synthetic-backup-token");
  // Observe real call-site options without opening a socket or using a real DB.
  connect.mockImplementation(() =>
    Object.assign(
      vi.fn(async () => []),
      {
        unsafe: vi.fn(async () => []),
        begin: vi.fn(),
        end: vi.fn(async () => undefined),
        options: { parsers: {}, serializers: {} },
      }
    )
  );

  await import("@/lib/db/queries");
  const { serviceDb } = await import("@/lib/db/service-client");
  serviceDb();
  const { tenantDb, closeTenantClient } = await import(
    "@/lib/db/tenant-client"
  );
  tenantDb();
  const { withPlatformClient } = await import("@/lib/db/platform-client");
  await withPlatformClient(async () => undefined);
  const { listProjects } = await import("@/lib/db/projects");
  await listProjects("synthetic-workspace");
  const { readWallet } = await import("@/lib/db/token-wallets");
  await readWallet("synthetic-workspace");
  const { creditBalance, useCreditsDatabase } = await import(
    "@/lib/saas/credits"
  );
  expect(await creditBalance("synthetic-workspace")).toBe(0);
  useCreditsDatabase(primary);
  const { getPublishedPost } = await import("@/lib/blog/store");
  expect(await getPublishedPost("synthetic-post")).toBeNull();
  const { GET } = await import("@/app/api/admin/backup/route");
  const response = await GET(
    new Request("https://preview.example.test/api/admin/backup", {
      headers: { "x-backup-token": "synthetic-backup-token" },
    })
  );
  expect(response.status).toBe(200);
  await closeTenantClient();

  expect(connect).toHaveBeenCalledTimes(10);
  for (const [url, options] of connect.mock.calls) {
    expect(url).toContain("sslmode=verify-full");
    expect(options.ssl.rejectUnauthorized).toBe(true);
    expect(options.ssl.ca).toContain(SUPABASE_ROOT_CA);
  }
});
