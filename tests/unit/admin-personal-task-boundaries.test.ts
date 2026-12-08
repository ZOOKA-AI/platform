import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as embeddedDrizzle } from "drizzle-orm/pglite";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const state = vi.hoisted(() => ({
  service: null as unknown,
  native: false,
  userId: "",
  organizationId: "",
  signedIn: true,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/service-client", () => ({
  serviceConnectionAvailable: () => Boolean(state.service),
  // PGlite has one connection: retain its privileged transaction instead of
  // deadlocking a second query behind it. Native PG uses a separate service
  // pool while the request transaction runs as the actual RLS runtime role.
  serviceDb: () =>
    state.native ? state.service : (commanderActiveDb() ?? state.service),
}));
vi.mock("@/lib/db/connection-policy", () => ({
  primaryDatabaseUrl: () => {
    const configured = process.env.ZOOKA_TEST_ADMIN_ACTOR_PG_URL;
    if (!configured) {
      return "postgres://unused@127.0.0.1:1/unused";
    }
    const url = new URL(configured);
    if (
      url.hostname !== "127.0.0.1" ||
      !url.pathname.startsWith("/zooka_personal_admin_fixture_")
    ) {
      throw new Error("disposable_local_admin_database_required");
    }
    return configured;
  },
  assertDatabaseBinding: (url: string) => url,
}));
vi.mock("@/lib/db/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/queries")>();
  return {
    ...actual,
    // PGlite has no network pool for post-commit audit writes. Native runs use
    // the actual adminDb selector and a disposable privileged primary pool.
    adminDb: () =>
      state.native ? actual.adminDb() : (commanderActiveDb() ?? state.service),
  };
});
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: async () =>
    state.signedIn ? { userId: state.userId, role: "admin" } : null,
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async () =>
    state.signedIn
      ? {
          organizationId: state.organizationId,
          role: "member",
          user: { id: state.userId, type: "regular" },
        }
      : null,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (
    actor: { organizationId: string; userId: string },
    work: () => Promise<unknown>
  ) => inRequest(actor, work),
}));
vi.mock("@/lib/admin/finance", () => ({
  readRevenue: async () => ({ state: "not_connected", current: null }),
  readHostingCost: async () => ({ state: "not_connected", current: null }),
}));
vi.mock("@/lib/admin/billing-audit", () => ({ runBillingAudit: vi.fn() }));
vi.mock("@/lib/saas/stripe-setup", () => ({
  describeStripeAccount: vi.fn(),
  ensurePlanPrices: vi.fn(),
  ensurePortalConfiguration: vi.fn(),
  ensureWebhook: vi.fn(),
}));

import { GET, POST } from "@/app/api/admin/control/route";
import { getCommandCenter } from "@/lib/admin/command-center";
import {
  decideApprovalFromAdmin,
  getControlSurface,
} from "@/lib/admin/control";
import { getCommandOverview, getIncidents } from "@/lib/admin/overview";
import { getDevelopment } from "@/lib/admin/sections";
import { drizzleDateSafe } from "@/lib/db/date-params";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

const ORG = "10000000-1111-4111-8111-111111111111";
const OTHER_ORG = "10000000-2222-4222-8222-222222222222";
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "aaaaaaaa-2222-4222-8222-222222222222";
const TASK_A = "40000000-1111-4111-8111-111111111111";
const TASK_B = "40000000-2222-4222-8222-222222222222";
const TASK_OTHER = "40000000-3333-4333-8333-333333333333";
const TASK_OPS = "40000000-4444-4444-8444-444444444444";
const TASK_LEGACY = "40000000-5555-4555-8555-555555555555";
const APPROVAL_A = "50000000-1111-4111-8111-111111111111";
const APPROVAL_B = "50000000-2222-4222-8222-222222222222";
const APPROVAL_OTHER = "50000000-3333-4333-8333-333333333333";
const APPROVAL_OPS = "50000000-4444-4444-8444-444444444444";
const APPROVAL_LEGACY = "50000000-5555-4555-8555-555555555555";
const APPROVAL_TASKLESS = "50000000-6666-4666-8666-666666666666";
const APPROVAL_CROSS_LINK = "50000000-7777-4777-8777-777777777777";
const viewerB = { organizationId: ORG, userId: B };
const nativeUrl = process.env.ZOOKA_TEST_ADMIN_ACTOR_PG_URL;
let embedded: PGlite | undefined;
let native: ReturnType<typeof postgres> | undefined;
let database: ReturnType<typeof drizzleDateSafe>;
let execute: (statement: string) => Promise<unknown>;

function compatibleHandle<T extends object>(handle: T): T {
  return new Proxy(handle, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property === "execute" && typeof value === "function") {
        return async (...args: unknown[]) => {
          const result = await value.apply(target, args);
          return Array.isArray(result) ? result : result.rows;
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function query(statement: string): Promise<Record<string, unknown>[]> {
  if (native) {
    return [...(await native.unsafe(statement))];
  }
  if (embedded) {
    return (await embedded.query<Record<string, unknown>>(statement)).rows;
  }
  throw new Error("admin_database_fixture_not_started");
}

async function inRequest<T>(
  actor: { organizationId: string; userId: string },
  work: () => Promise<T>
): Promise<T> {
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.organization_id', ${actor.organizationId}, true), set_config('app.user_id', ${actor.userId}, true)`
    );
    if (native && process.env.TENANT_RLS_ENABLED === "on") {
      await tx.execute(sql`set local role zooka_runtime`);
    }
    return runWithCommanderDb(compatibleHandle(tx), work);
  });
}

beforeAll(async () => {
  if (nativeUrl) {
    const url = new URL(nativeUrl);
    if (
      url.hostname !== "127.0.0.1" ||
      !url.pathname.startsWith("/zooka_personal_admin_fixture_")
    ) {
      throw new Error("disposable_local_admin_database_required");
    }
    const client = postgres(nativeUrl, {
      max: 5,
      onnotice: () => {
        // Expected notices from the disposable migration fixture are not errors.
      },
    });
    native = client;
    state.native = true;
    database = drizzleDateSafe(native);
    execute = (statement) => client.unsafe(statement);
  } else {
    const engine = new PGlite();
    embedded = engine;
    database = embeddedDrizzle(engine) as unknown as typeof database;
    execute = (statement) => engine.exec(statement);
  }
  state.service = compatibleHandle(database);
  await execute(
    'create table "Organization" (id uuid primary key); create table "User" (id uuid primary key); create role zooka_runtime nologin nosuperuser nobypassrls; create table "OrganizationMember" ("organizationId" uuid, "userId" uuid, role text, primary key ("organizationId", "userId"));'
  );
  for (const name of [
    "0027_agent_command_center.sql",
    "0029_workspace_secrets.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0030_agent_rls_policies.sql",
    "pending/0033_decision_audit_uniqueness.sql",
    "pending/0038_schedule_and_agent_model.sql",
    "pending/0040_agent_tools_and_instructions.sql",
    "pending/0041_workspace_projects.sql",
    "pending/0034_agent_execution.sql",
    "pending/0035_worker_lease_and_scheduler.sql",
    "pending/0070_agent_permissions.sql",
    "pending/0083_task_actor_identity.sql",
  ]) {
    await execute(readFileSync(`lib/db/migrations/${name}`, "utf8"));
  }
  await execute(
    'create table "PlatformAuditLog" (id uuid primary key default gen_random_uuid(), "actorUserId" uuid, action text not null, target text, outcome text not null, metadata jsonb, "createdAt" timestamp default now()); create table "PlatformFlag" (key text primary key, value jsonb, note text, "updatedBy" uuid, "updatedAt" timestamp default now()); grant usage on schema public to zooka_runtime; grant select,insert,update,delete on "OrganizationMember", "AgentTask", "AgentApproval", "AgentDecision", "AgentExecution" to zooka_runtime;'
  );
  // Empty aggregate-only sources keep unrelated dashboard queries valid in the
  // same transaction; no user content is needed to prove personal row filtering.
  await execute(`alter table "User" add column email text;
    alter table "OrganizationMember" add column "createdAt" timestamp default now();
    create table "Chat" (id uuid primary key default gen_random_uuid(), "organizationId" uuid, "createdAt" timestamp default now());
    create table "Message_v2" (id uuid primary key default gen_random_uuid(), "chatId" uuid, "createdAt" timestamp default now());
    create table "UsageEvent" (id uuid primary key default gen_random_uuid(), "organizationId" uuid, "userId" uuid, event text, quantity int default 1, "createdAt" timestamp default now());
    create table "AgentMessage" (id uuid primary key default gen_random_uuid(), "organizationId" uuid);
    create table "MediaJob" (id uuid primary key default gen_random_uuid(), "organizationId" uuid, status text);
    create table "BrowserSession" (id uuid primary key default gen_random_uuid(), "organizationId" varchar(64));
    create table "MailMessage" (id uuid primary key default gen_random_uuid(), "organizationId" uuid);
    create table "Subscription" (id uuid primary key default gen_random_uuid(), plan text, status text);`);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("external_network_forbidden_in_admin_fixture");
    })
  );
  for (const key of [
    "VERCEL_TOKEN",
    "WORKER_GITHUB_TOKEN",
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "N8N_API_KEY",
  ]) {
    vi.stubEnv(key, "");
  }
}, 60_000);

beforeEach(async () => {
  state.organizationId = ORG;
  state.userId = B;
  state.signedIn = true;
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  await execute(
    'delete from "AgentExecution"; delete from "AgentApproval"; delete from "AgentDecision"; delete from "AgentTask"; delete from "PlatformAuditLog"; delete from "OrganizationMember";'
  );
  await execute(
    `insert into "Organization" values ('${ORG}'),('${OTHER_ORG}') on conflict do nothing; insert into "User" values ('${A}'),('${B}') on conflict do nothing; insert into "OrganizationMember" values ('${ORG}','${A}','owner'),('${ORG}','${B}','member'),('${OTHER_ORG}','${B}','member');`
  );
  await execute(`insert into "AgentTask" (id,"organizationId","actorUserId",title,instruction,payload) values
    ('${TASK_A}','${ORG}','${A}','PRIVATE_A_TITLE','private A instruction','{"tool":"browser_task_run"}'),
    ('${TASK_B}','${ORG}','${B}','PRIVATE_B_TITLE','private B instruction','{"tool":"github_repo_inspect"}'),
    ('${TASK_OTHER}','${OTHER_ORG}','${B}','OTHER_ORG_TITLE','other org instruction','{"tool":"github_repo_inspect"}'),
    ('${TASK_OPS}','${ORG}',null,'OPERATIONAL_TITLE','workspace inspection','{"tool":"workspace_readiness_inspect"}'),
    ('${TASK_LEGACY}','${ORG}',null,'LEGACY_PRIVATE_TITLE','unknown account owner','{"tool":"github_repo_inspect"}');`);
  await execute(`insert into "AgentApproval" (id,"organizationId","taskId",reason) values
    ('${APPROVAL_A}','${ORG}','${TASK_A}','PRIVATE_A_REASON'),
    ('${APPROVAL_B}','${ORG}','${TASK_B}','PRIVATE_B_REASON'),
    ('${APPROVAL_OTHER}','${OTHER_ORG}','${TASK_OTHER}','OTHER_ORG_REASON'),
    ('${APPROVAL_OPS}','${ORG}','${TASK_OPS}','OPERATIONAL_REASON'),
    ('${APPROVAL_LEGACY}','${ORG}','${TASK_LEGACY}','LEGACY_PRIVATE_REASON'),
    ('${APPROVAL_TASKLESS}','${ORG}',null,'TASKLESS_UNPROVEN_REASON'),
    ('${APPROVAL_CROSS_LINK}','${ORG}','${TASK_OTHER}','CROSS_LINK_REASON');`);
  await execute(
    `insert into "AgentExecution" ("organizationId","taskId",tool) values ('${ORG}','${TASK_A}','PRIVATE_A_TOOL'),('${ORG}','${TASK_B}','PRIVATE_B_TOOL'),('${ORG}','${TASK_OPS}','OPERATIONAL_TOOL'),('${ORG}','${TASK_OTHER}','CROSS_LINK_TOOL');`
  );
  await execute(`insert into "PlatformAuditLog" ("actorUserId",action,target,outcome,metadata) values
    ('${A}','approval.approve','${APPROVAL_A}','success','{"organizationId":"${ORG}","reason":"PRIVATE_A_AUDIT"}'),
    ('${B}','approval.reject','${APPROVAL_B}','success','{"organizationId":"${ORG}","reason":"PRIVATE_B_AUDIT"}'),
    ('${B}','approval.approve','${APPROVAL_OTHER}','success','{"organizationId":"${OTHER_ORG}","reason":"OTHER_ORG_AUDIT"}'),
    ('${B}','approval.approve','${APPROVAL_A}','success','{"organizationId":"${ORG}","reason":"OLD_ADMIN_OVERRIDE_A_AUDIT"}'),
    ('${B}','approval.reject','${APPROVAL_TASKLESS}','success','{"organizationId":"${ORG}","reason":"TASKLESS_UNPROVEN_AUDIT"}'),
    ('${B}','approval.reject','${APPROVAL_CROSS_LINK}','success','{"organizationId":"${ORG}","reason":"CROSS_LINK_AUDIT"}'),
    ('${B}','approval.decide','not-a-uuid','refused','{"organizationId":"${ORG}","reason":"UNPROVEN_AUDIT"}'),
    ('${A}','approval.approve','${APPROVAL_OPS}','success','{"organizationId":"${ORG}","reason":"OPERATIONAL_APPROVAL_AUDIT"}'),
    ('${A}','emergency_stop.engage','platform','success','{"reason":"OPERATIONAL_EVENT"}');`);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  state.service = null;
  await native?.end();
  await embedded?.close();
});

describe.each(["on", "off"])(
  "admin personal boundaries with tenant flag %s",
  (flag) => {
    it("keeps private titles/reasons scoped while retaining explicit operational tasks and aggregate counts", async () => {
      vi.stubEnv("TENANT_RLS_ENABLED", flag);
      const development = await inRequest(viewerB, () =>
        getDevelopment(ORG, B)
      );
      const incidents = await inRequest(viewerB, () => getIncidents(ORG, B));
      for (const section of [development, incidents]) {
        const content = JSON.stringify(section.tables);
        expect(content).toContain("PRIVATE_B_TITLE");
        expect(content).toContain("OPERATIONAL_TITLE");
        for (const forbidden of [
          "PRIVATE_A",
          "OTHER_ORG",
          "LEGACY_PRIVATE",
          "TASKLESS_UNPROVEN",
          "CROSS_LINK",
        ]) {
          expect(content).not.toContain(forbidden);
        }
      }
      expect(
        development.metrics.find((metric) => metric.key === "tasks_open")?.value
      ).toBe(4);
      expect(
        development.metrics.find((metric) => metric.key === "approvals_waiting")
          ?.value
      ).toBe(7);
      const overview = await inRequest(viewerB, () =>
        getCommandOverview(ORG, B)
      );
      const rows = JSON.stringify(
        overview.tables.find((table) => table.key === "recent_executions")
      );
      expect(rows).toContain("PRIVATE_B_TOOL");
      expect(rows).toContain("OPERATIONAL_TOOL");
      expect(rows).not.toContain("PRIVATE_A_TOOL");
      expect(rows).not.toContain("CROSS_LINK_TOOL");
    });

    it("filters control and command-center detail rows independently of platform role and keeps global counts", async () => {
      vi.stubEnv("TENANT_RLS_ENABLED", flag);
      const surface = await inRequest(viewerB, () =>
        getControlSurface(viewerB)
      );
      expect(surface.approvals.map((row) => row.id).sort()).toEqual(
        [APPROVAL_B, APPROVAL_OPS].sort()
      );
      expect(JSON.stringify(surface.events)).toContain("PRIVATE_B_AUDIT");
      expect(JSON.stringify(surface.events)).toContain("OPERATIONAL_EVENT");
      expect(JSON.stringify(surface.events)).toContain(
        "OPERATIONAL_APPROVAL_AUDIT"
      );
      for (const forbidden of [
        "PRIVATE_A_AUDIT",
        "OTHER_ORG_AUDIT",
        "OLD_ADMIN_OVERRIDE_A_AUDIT",
        "UNPROVEN_AUDIT",
        "CROSS_LINK_AUDIT",
      ]) {
        expect(JSON.stringify(surface.events)).not.toContain(forbidden);
      }
      const center = await inRequest(viewerB, () =>
        getCommandCenter("super_admin", viewerB)
      );
      expect(center.approvals.pending).toBe(7);
      expect(center.approvals.items.map((row) => row.id).sort()).toEqual(
        [APPROVAL_B, APPROVAL_OPS].sort()
      );
      expect(center.audit.items.map((row) => row.target)).not.toContain(
        APPROVAL_A
      );
      expect(center.audit.items.map((row) => row.target)).not.toContain(
        APPROVAL_OTHER
      );
    });

    it("never lets admin B approve A's exact personal command or a cross-organization record", async () => {
      vi.stubEnv("TENANT_RLS_ENABLED", flag);
      for (const approvalId of [
        APPROVAL_A,
        APPROVAL_OTHER,
        APPROVAL_CROSS_LINK,
        APPROVAL_LEGACY,
        APPROVAL_TASKLESS,
      ]) {
        const accepted = await inRequest(viewerB, () =>
          decideApprovalFromAdmin({
            organizationId: ORG,
            approvalId,
            decision: "approved",
            decidedBy: B,
          })
        );
        expect(accepted).toBe(false);
        const [row] = await query(
          `select status,"decidedBy" from "AgentApproval" where id='${approvalId}'`
        );
        expect(row).toEqual({ status: "pending", decidedBy: null });
        const audit = await query(
          `select outcome from "PlatformAuditLog" where action='approval.approve' and "actorUserId"='${B}' and target='${approvalId}' and metadata->>'organizationId'='${ORG}' and metadata->>'reason'='approval_not_found'`
        );
        expect(audit).toEqual([{ outcome: "refused" }]);
      }
    });

    it("keeps the owner's own and explicit operational approvals functional and reports losing retries honestly", async () => {
      vi.stubEnv("TENANT_RLS_ENABLED", flag);
      for (const approvalId of [APPROVAL_B, APPROVAL_OPS]) {
        const input = {
          organizationId: ORG,
          approvalId,
          decision: "approved" as const,
          decidedBy: B,
          reason: "My explicit approval",
        };
        expect(
          await inRequest(viewerB, () => decideApprovalFromAdmin(input))
        ).toBe(true);
        expect(
          await inRequest(viewerB, () => decideApprovalFromAdmin(input))
        ).toBe(false);
        const [row] = await query(
          `select status,"decidedBy" from "AgentApproval" where id='${approvalId}'`
        );
        expect(row).toEqual({ status: "approved", decidedBy: B });
        const decisions = await query(
          `select body from "AgentDecision" where "approvalId"='${approvalId}'`
        );
        expect(decisions).toEqual([{ body: "My explicit approval" }]);
      }
    });
  }
);

it("does not interpret an omitted viewer as an unrestricted internal dispatcher", async () => {
  const development = await inRequest(viewerB, () => getDevelopment(ORG));
  const content = JSON.stringify(development.tables);
  expect(content).toContain("OPERATIONAL_TITLE");
  expect(content).not.toContain("PRIVATE_A");
  expect(content).not.toContain("PRIVATE_B");
  expect(content).not.toContain("LEGACY_PRIVATE");
  expect(content).not.toContain("TASKLESS_UNPROVEN");
  const surface = await inRequest(viewerB, () => getControlSurface());
  expect(surface.approvals).toEqual([]);
  expect(JSON.stringify(surface.events)).not.toContain("PRIVATE_");
});

it("binds the actual admin API to its current session, ignores client actor/organization overrides and denies missing access", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  const get = await inRequest(viewerB, () => GET());
  expect(get.status).toBe(200);
  expect(get.headers.get("cache-control")).toBe("no-store");
  expect(
    (await get.json()).approvals.map((row: { id: string }) => row.id).sort()
  ).toEqual([APPROVAL_B, APPROVAL_OPS].sort());
  const decide = (approvalId: string) =>
    POST(
      new Request("https://preview.example/api/admin/control", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "approval",
          approvalId,
          decision: "approved",
          organizationId: OTHER_ORG,
          decidedBy: A,
          viewerUserId: A,
        }),
      })
    );
  for (const approvalId of [APPROVAL_A, APPROVAL_OTHER]) {
    const response = await decide(approvalId);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  }
  expect((await decide(APPROVAL_B)).status).toBe(200);
  const [row] = await query(
    `select status,"decidedBy" from "AgentApproval" where id='${APPROVAL_B}'`
  );
  expect(row).toEqual({ status: "approved", decidedBy: B });
  state.signedIn = false;
  expect((await GET()).status).toBe(403);
  expect((await decide(APPROVAL_OPS)).status).toBe(403);
});
