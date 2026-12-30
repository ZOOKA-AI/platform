import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const state = vi.hoisted(() => ({
  db: null as unknown,
  dispatchReady: false,
  failRead: false,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => {
    if (state.failRead) {
      throw new Error("synthetic-private-connection-detail");
    }
    return state.db;
  },
  get db() {
    return state.db;
  },
}));
vi.mock("@/lib/db/service-client", () => ({
  serviceConnectionAvailable: () => state.dispatchReady,
  serviceDb: () => state.db,
}));
vi.mock("@/lib/db/approval-reporter-client", () => ({
  withApprovalReporterClient: async (
    read: (sql: typeof fixtureQuery) => Promise<unknown>
  ) => {
    if (state.failRead) {
      throw new Error("synthetic-private-connection-detail");
    }
    return read(fixtureQuery);
  },
}));
// The PG17 suite exercises the reviewed definer and its database clock. This
// PGlite fixture uses the actual legacy count and isolates the v2 transport.
vi.mock("@/lib/db/approval-aggregate.mjs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/approval-aggregate.mjs")>()),
  readVerifiedAggregate: vi.fn(async () => 2),
}));
vi.mock("@/lib/ops/approval-alert-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ops/approval-alert-store")>()),
  approvalReminderReceipts: vi.fn(async (accepted: string[] | null) => ({
    receipts: accepted ?? ["opaque-a", "opaque-b"],
    more: false,
  })),
}));

import { workerCandidates } from "@/lib/agents/command-center";
import { approvalReminderReceipts } from "@/lib/ops/approval-alert-store";
import {
  checkStaleApprovals,
  resetOwnerAlertsForTest,
  STALE_APPROVAL_AFTER_MS,
} from "@/lib/ops/owner-alerts";

const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "20000000-0000-4000-8000-000000000002";
const AGENT_A = "30000000-0000-4000-8000-000000000003";
const ACTOR_A = "40000000-0000-4000-8000-000000000004";
const T0 = Date.parse("2026-12-26T12:00:00Z");
const PRIVATE_TEXT = "synthetic-fixture-only-request-detail";
const pg = new PGlite();
const fetchMock = vi.fn(
  async (_url: string, request: RequestInit) =>
    new Response(null, {
      status: 200,
      headers: {
        "X-Zooka-Durably-Accepted":
          new Headers(request.headers).get("Idempotency-Key") ?? "",
      },
    })
);
const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

async function fixtureQuery(
  strings: TemplateStringsArray,
  ...values: unknown[]
) {
  const text = strings
    .map((part, index) => (index ? `$${index}${part}` : part))
    .join("");
  return (await pg.query(text, values)).rows;
}

beforeAll(async () => {
  state.db = drizzle(pg);
  for (const name of [
    "0027_agent_command_center.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0030_agent_rls_policies.sql",
    "pending/0031_tenant_runtime_role.sql",
    "pending/0034_agent_execution.sql",
    "pending/0038_schedule_and_agent_model.sql",
    "pending/0093_approval_alert_monitor.sql",
  ]) {
    const migration = readFileSync(
      join(process.cwd(), "lib/db/migrations", name),
      "utf8"
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) {
        await pg.exec(statement);
      }
    }
  }
  // The dispatch reader projects the stored actor without loading task contents.
  await pg.exec('ALTER TABLE "AgentTask" ADD COLUMN "actorUserId" uuid');
});

beforeEach(async () => {
  await pg.exec(
    'SET SESSION AUTHORIZATION postgres; RESET ROLE; DELETE FROM "AgentApproval"; DELETE FROM "AgentTask"; DELETE FROM "AgentIdentity"'
  );
  state.failRead = false;
  state.dispatchReady = false;
  resetOwnerAlertsForTest();
  fetchMock.mockClear();
  errorLog.mockClear();
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("ALERT_WEBHOOK_URL", "");
  vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", "");
  vi.stubEnv("ALERT_WEBHOOK_AUTH_VALUE", "");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  await pg.exec(
    "SET SESSION AUTHORIZATION postgres; RESET ROLE; RESET app.organization_id"
  );
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  errorLog.mockRestore();
  await pg.close();
});

async function request(
  organizationId: string,
  createdAt: number,
  taskId: string | null = null,
  status = "pending"
) {
  const result = await pg.query<{ id: string }>(
    `INSERT INTO "AgentApproval" ("organizationId","taskId",status,reason,"createdAt")
      VALUES ($1,$2,$3,$4,$5::text::timestamp) RETURNING id`,
    [
      organizationId,
      taskId,
      status,
      PRIVATE_TEXT,
      new Date(createdAt).toISOString(),
    ]
  );
  return result.rows[0].id;
}
async function task(organizationId: string) {
  const result = await pg.query<{ id: string }>(
    `INSERT INTO "AgentTask" ("organizationId",title,instruction,payload)
      VALUES ($1,$2,'synthetic only','{"tool":"workspace_readiness_inspect"}') RETURNING id`,
    [organizationId, PRIVATE_TEXT]
  );
  return result.rows[0].id;
}
async function asReportingRole() {
  await pg.exec("SET SESSION AUTHORIZATION zooka_approval_reporter");
}
async function snapshot() {
  return (
    await pg.query<{
      id: string;
      status: string;
      decidedBy: string | null;
      decidedAt: Date | null;
      createdAt: Date;
    }>(
      'SELECT id,status,"decidedBy","decidedAt","createdAt" FROM "AgentApproval" ORDER BY id'
    )
  ).rows;
}

test("24-hour boundary is inclusive and never mutates a general approval", async () => {
  expect(STALE_APPROVAL_AFTER_MS).toBe(86_400_000);
  await request(ORG_A, T0 - STALE_APPROVAL_AFTER_MS);
  const original = await snapshot();
  await asReportingRole();
  expect(await checkStaleApprovals(new Date(T0 - 1), 0)).toEqual({
    status: "ok",
    count: 0,
  });
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "logged",
    count: 1,
  });
  expect(await checkStaleApprovals(new Date(T0 + 1), 0)).toEqual({
    status: "logged",
    count: 1,
  });
  expect(fetchMock).not.toHaveBeenCalled();
  await pg.exec("SET SESSION AUTHORIZATION postgres");
  expect(await snapshot()).toEqual(original);
  expect(original[0]).toMatchObject({
    status: "pending",
    decidedBy: null,
    decidedAt: null,
  });
});

test("only effective pending requests count and the alert contains no task or tenant detail", async () => {
  const older = T0 - STALE_APPROVAL_AFTER_MS - 100;
  const taskA = await task(ORG_A);
  await request(ORG_A, older, taskA);
  await request(ORG_A, T0 - 100, taskA, "approved");
  await request(ORG_A, older, null, "rejected");
  await request(ORG_A, older);
  await request(ORG_B, older);
  await request(ORG_B, T0 - 100);
  const original = await snapshot();
  await asReportingRole();
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "logged",
    count: 2,
  });
  vi.stubEnv("ALERT_WEBHOOK_URL", "https://fixture.invalid/alert");
  vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", "a".repeat(64));
  vi.stubEnv("APPROVAL_REMINDER_MODE", "v2");
  vi.stubEnv("APPROVAL_REMINDER_RELAY_IDEMPOTENT", "on");
  vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", "x-fixture-auth");
  vi.stubEnv("ALERT_WEBHOOK_AUTH_VALUE", "fixture");
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "sent",
    count: 2,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const fetchCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(fetchCall[1].body))).toEqual({
    event: "agent_approvals_pending_24h",
    count: 1,
    thresholdHours: 24,
    text: expect.stringContaining("last check"),
  });
  const output = JSON.stringify([fetchMock.mock.calls, errorLog.mock.calls]);
  for (const item of [
    PRIVATE_TEXT,
    ORG_A,
    ORG_B,
    taskA,
    ...original.map((row) => row.id),
  ]) {
    expect(output).not.toContain(item);
  }
  // The reporting role is not allowed to change the decision.
  await expect(
    pg.exec("UPDATE \"AgentApproval\" SET status='approved'")
  ).rejects.toThrow();
  await pg.exec("SET SESSION AUTHORIZATION postgres");
  expect(await snapshot()).toEqual(original);
});

test("a partially rejected batch acknowledges only the accepted receipt", async () => {
  await request(ORG_A, T0 - STALE_APPROVAL_AFTER_MS);
  await request(ORG_B, T0 - STALE_APPROVAL_AFTER_MS);
  await asReportingRole();
  vi.stubEnv("ALERT_WEBHOOK_URL", "https://fixture.invalid/alert");
  vi.stubEnv("APPROVAL_REPORTER_POLICY_SHA256", "a".repeat(64));
  vi.stubEnv("APPROVAL_REMINDER_MODE", "v2");
  vi.stubEnv("APPROVAL_REMINDER_RELAY_IDEMPOTENT", "on");
  vi.stubEnv("ALERT_WEBHOOK_AUTH_HEADER", "x-fixture-auth");
  vi.stubEnv("ALERT_WEBHOOK_AUTH_VALUE", "fixture");
  fetchMock.mockRejectedValueOnce(new Error("private relay error"));
  vi.mocked(approvalReminderReceipts).mockClear();
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "failed",
    count: 2,
  });
  expect(vi.mocked(approvalReminderReceipts).mock.calls).toEqual([
    [null],
    [["opaque-b"]],
  ]);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
    "private relay error"
  );
});

test("a reporting role cannot be replaced by a tenant runtime role or privileged connection", async () => {
  await request(ORG_A, T0 - STALE_APPROVAL_AFTER_MS);
  await request(ORG_B, T0 - STALE_APPROVAL_AFTER_MS);
  await pg.exec("SET ROLE zooka_runtime");
  await pg.query("SELECT set_config('app.organization_id',$1,false)", [ORG_A]);
  const visible = (
    await pg.query<{ n: number }>(
      'SELECT count(*)::int as n FROM "AgentApproval"'
    )
  ).rows[0].n;
  expect(visible).toBe(1);
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "failed",
    count: null,
  });
  await pg.exec("RESET ROLE");
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "failed",
    count: null,
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("old pending approval still blocks its task but does not block unrelated work", async () => {
  const held = await task(ORG_A);
  const runnable = await task(ORG_A);
  const foreign = await task(ORG_B);
  await pg.query('UPDATE "AgentTask" SET "actorUserId"=$1 WHERE id=$2', [
    ACTOR_A,
    runnable,
  ]);
  await request(ORG_A, T0 - STALE_APPROVAL_AFTER_MS * 2, held);
  await asReportingRole();
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "logged",
    count: 1,
  });
  const agent = {
    id: AGENT_A,
    organizationId: ORG_A,
    environment: "production",
  } as Parameters<typeof workerCandidates>[0];
  expect(() => workerCandidates(agent, "workspace_readiness_inspect")).toThrow(
    "task_dispatch_context_unavailable"
  );
  // The service reader can see both fixture workspaces. Its worker query must
  // still restrict the result to the authenticated agent's workspace.
  await pg.exec("SET SESSION AUTHORIZATION postgres; RESET ROLE");
  state.dispatchReady = true;
  expect(await workerCandidates(agent, "workspace_readiness_inspect")).toEqual([
    { id: runnable, actorUserId: ACTOR_A },
  ]);
  expect(
    await workerCandidates(agent, "workspace_readiness_inspect", held)
  ).toEqual([]);
  expect(
    await workerCandidates(agent, "workspace_readiness_inspect", foreign)
  ).toEqual([]);
  await pg.exec("SET ROLE zooka_runtime");
  await pg.query("SELECT set_config('app.organization_id',$1,false)", [ORG_A]);
  expect((await pg.query('SELECT status FROM "AgentApproval"')).rows).toEqual([
    { status: "pending" },
  ]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("flag-off monitoring does not query a fallback connection", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  state.failRead = true;
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "failed",
    count: null,
  });
  expect(errorLog).toHaveBeenCalledWith(
    "agent_approval_age_check_unverified_scope"
  );
  expect(errorLog).not.toHaveBeenCalledWith("agent_approval_age_check_failed");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("an unknown reporting count is logged as failed without connection details", async () => {
  state.failRead = true;
  expect(await checkStaleApprovals(new Date(T0), 0)).toEqual({
    status: "failed",
    count: null,
  });
  expect(errorLog).toHaveBeenCalledWith("agent_approval_age_check_failed");
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
    "synthetic-private-connection-detail"
  );
  expect(fetchMock).not.toHaveBeenCalled();
});
