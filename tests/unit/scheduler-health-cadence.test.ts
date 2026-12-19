import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { GET } from "@/app/api/agents/health/route";
import deployment from "../../vercel.json";

const state = vi.hoisted(() => ({
  db: null as ReturnType<typeof drizzle> | null,
}));
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => state.db,
  get db() {
    return state.db;
  },
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: async () => ({ role: "owner" }),
  callerOrganizationId: () => "workspace-a",
  canManage: () => true,
  json: (body: unknown, status: number) => Response.json(body, { status }),
}));

const pg = new PGlite();
beforeAll(async () => {
  state.db = drizzle(pg);
  await pg.exec(`CREATE TABLE "AgentTask" ("organizationId" text, status text, "createdAt" timestamp);
  CREATE TABLE "AgentExecution" ("organizationId" text, status text, "startedAt" timestamp, "leaseExpiresAt" timestamp);
  CREATE TABLE "SchedulerRun" (id uuid DEFAULT gen_random_uuid(), "startedAt" timestamp, status text, detail json, error text);`);
});

beforeEach(async () => {
  await pg.exec('TRUNCATE "SchedulerRun", "AgentTask"');
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T18:00:00Z"));
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("CRON_SECRET", "fixture");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await pg.close();
});

async function pass(
  start: string,
  status = "finished",
  config: Record<string, string> = {}
) {
  await pg.query(
    `INSERT INTO "SchedulerRun" ("startedAt",status,detail,error) VALUES ($1::text::timestamp,$2,$3::json,'private-other-tenant-error')`,
    [start, status, JSON.stringify({ config })]
  );
}
async function health() {
  const response = await GET(new Request("http://localhost/api/agents/health"));
  const body = await response.json();
  const scheduler = body.signals.find(
    (signal: { name: string }) => signal.name === "scheduler"
  );
  return [
    response.status,
    scheduler?.status,
    JSON.stringify(body).includes("private-other-tenant-error"),
  ];
}

test("a completed daily Vercel pass covers the rest of its UTC day", async () => {
  expect(
    deployment.crons.find(({ path }) => path === "/api/agents/scheduler")
      ?.schedule
  ).toBe("0 2 * * *");
  await pass("2026-12-19 02:00:47");
  expect(await health()).toEqual([200, "ok", false]);
  vi.setSystemTime(new Date("2026-12-20T02:09:59Z"));
  expect(await health()).toEqual([200, "ok", false]);
  vi.setSystemTime(new Date("2026-12-20T02:10:00Z"));
  expect(await health()).toEqual([503, "critical", false]);
});

test("a missing production pass or a pass just before the due slot cannot report success", async () => {
  expect(await health()).toEqual([503, "critical", false]);
  await pass("2026-12-19 01:59:59");
  expect(await health()).toEqual([503, "critical", false]);
});

test("workspace passes neither replace a global failure nor expose its raw error", async () => {
  await pass("2026-12-19 17:00:00", "failed");
  await pass("2026-12-19 17:29:00", "finished", {
    organizationId: "workspace-b",
  });
  await pass("2026-12-19 17:30:00", "running");
  expect(await health()).toEqual([503, "critical", false]);
});

test("a global pass in progress cannot mask a failed pass", async () => {
  await pass("2026-12-19 17:00:00", "failed");
  await pass("2026-12-19 17:59:00", "running");
  expect(await health()).toEqual([503, "critical", false]);
});

test("a stale manual-only Preview has no global evidence and still detects stuck work", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  await pass("2026-12-10 10:51:15", "finished", {
    organizationId: "workspace-b",
  });
  expect(await health()).toEqual([200, "warn", false]);
  await pg.exec(
    `INSERT INTO "AgentTask" VALUES ('workspace-a','pending','2026-12-19 14:00:00')`
  );
  expect(await health()).toEqual([503, "warn", false]);
});

test.each(["finished", "failed", "idle"])(
  "scoped %s cannot affect another workspace",
  async (status) => {
    await pass("2026-12-19 02:00:47");
    await pass("2026-12-19 17:55:00", status, {
      organizationId: "workspace-b",
    });
    expect(await health()).toEqual([200, "ok", false]);
  }
);

test.each(["preview", "development"])(
  "%s keeps the 90-minute threshold for a global runner",
  async (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    await pass("2026-12-19 16:30:01");
    expect(await health()).toEqual([200, "ok", false]);
    vi.setSystemTime(new Date("2026-12-19T18:00:01Z"));
    expect(await health()).toEqual([503, "critical", false]);
  }
);

test("an actual recent failure is critical even in Preview", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  await pass("2026-12-19 17:59:00", "failed");
  expect(await health()).toEqual([503, "critical", false]);
});

test("a schedule materialisation error is critical even when the queue scan finished", async () => {
  await pass("2026-12-19 02:00:01");
  await pg.exec(
    `UPDATE "SchedulerRun" SET detail='{"materialiseError":"schedule_materialisation_failed"}'`
  );
  expect(await health()).toEqual([503, "critical", false]);
});

test("an unscoped running row cannot certify a slot or invalidate a completed one", async () => {
  await pass("2026-12-19 02:00:01");
  await pass("2026-12-19 17:50:00", "running");
  expect(await health()).toEqual([200, "ok", false]);
  vi.setSystemTime(new Date("2026-12-20T02:10:00Z"));
  await pass("2026-12-20 02:00:00", "running");
  expect(await health()).toEqual([503, "critical", false]);
});

test("an external runner without the production cron keeps its original deadline", async () => {
  vi.stubEnv("CRON_SECRET", undefined);
  await pass("2026-12-19 14:00:00");
  expect(await health()).toEqual([503, "critical", false]);
});
