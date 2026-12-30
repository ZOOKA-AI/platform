import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as embeddedDrizzle } from "drizzle-orm/pglite";
import { drizzle as postgresDrizzle } from "drizzle-orm/postgres-js";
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
import { requireTestValue } from "@/tests/helpers/require-test-value";

const state = vi.hoisted(() => ({
  service: null as unknown,
  runtime: vi.fn(),
}));
vi.mock("@/lib/db/service-client", () => ({
  serviceConnectionAvailable: () => Boolean(state.service),
  serviceDb: () => state.service,
}));
// Any accidental unscoped query must hit an unused local port, never a saved URL.
vi.mock("@/lib/db/connection-policy", () => ({
  primaryDatabaseUrl: () => "postgres://unused@127.0.0.1:1/unused",
  assertDatabaseBinding: (url: string) => url,
}));
vi.mock("@/lib/browser/runtime", () => ({ browserRuntime: state.runtime }));

import {
  type CreateTaskInput,
  cancelTask,
  claimTask,
  createTask,
  decideApproval,
  failPendingTask,
  getTask,
  getTaskDispatchMetadata,
  listTaskPage,
  listTasks,
  nextTaskDispatchMetadata,
  reportTask,
  requestTaskApproval,
  retryTask,
  startExecution,
} from "@/lib/agents/command-center";
import {
  createSchedule,
  getSchedule,
  listSchedules,
  materialiseDueSchedules,
  scheduleHistory,
  updateSchedule,
} from "@/lib/agents/schedule";
import { reserveTaskAgentUsage } from "@/lib/agents/task-admission";
import { githubRepoProbe } from "@/lib/agents/worker-tools/github-inspect";
import {
  appendEvent,
  applyInput,
  controlSession,
  createSession,
  expireSession,
  getSession,
  listEvents,
  listEvidence,
  listSessions,
  recordEvidence,
  recoverSession,
} from "@/lib/browser/sessions";
import {
  reserveWorkspaceUsage,
  settleWorkspaceUsageReservation,
} from "@/lib/db/queries";
import { runWithCommanderDb } from "@/lib/db/tenant-context";
import {
  createWorkspaceSecret,
  getPersonalWorkspaceSecretValue,
  rotateWorkspaceSecret,
} from "@/lib/db/workspace-secrets";
import { bindIntegrationActor } from "@/lib/integrations/db-phase";
import { encryptWorkspaceSecret } from "@/lib/workspace/secrets/crypto";

const ORG = "10000000-1111-4111-8111-111111111111";
const OTHER_ORG = "10000000-2222-4222-8222-222222222222";
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "aaaaaaaa-2222-4222-8222-222222222222";
const AGENT = "30000000-1111-4111-8111-111111111111";
const OTHER_AGENT = "30000000-2222-4222-8222-222222222222";
const LEGACY = "40000000-1111-4111-8111-111111111111";
const actorA = { organizationId: ORG, userId: A };
const actorB = { organizationId: ORG, userId: B };
const agent = {
  id: AGENT,
  organizationId: ORG,
  scopes: ["task:claim", "task:report"],
};
const nativeUrl = process.env.ZOOKA_TEST_WORKER_ACTOR_PG_URL;
let pg: PGlite | undefined;
let native: ReturnType<typeof postgres> | undefined;
let database: ReturnType<typeof postgresDrizzle>;
let exec: (statement: string) => Promise<unknown>;
const migration = (name: string) =>
  readFileSync(`lib/db/migrations/${name}`, "utf8");
const normalize = <T>(result: unknown): T[] =>
  Array.isArray(result) ? result : (result as { rows: T[] }).rows;

async function query(statement: string): Promise<Record<string, unknown>[]> {
  if (native) {
    return [...(await native.unsafe(statement))];
  }
  return (await requireTestValue(pg).query<Record<string, unknown>>(statement))
    .rows;
}

async function asActor<T>(
  actor: { organizationId: string; userId: string },
  work: () => Promise<T>,
  role = "zooka_runtime"
): Promise<T> {
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.organization_id', ${actor.organizationId}, true), set_config('app.user_id', ${actor.userId}, true)`
    );
    await tx.execute(sql.raw(`set local role ${role}`));
    return runWithCommanderDb(tx, work);
  });
}

async function admin<T>(work: () => Promise<T>): Promise<T> {
  return database.transaction((tx) => runWithCommanderDb(tx, work));
}

async function countUsage() {
  return Number((await query('select count(*) as n from "UsageEvent"'))[0].n);
}

async function taskFor(userId = A, extra: Partial<CreateTaskInput> = {}) {
  return asActor({ organizationId: ORG, userId }, () =>
    createTask({
      organizationId: ORG,
      actorUserId: userId,
      createdBy: "user:aaaaaaaa",
      title: "Personal inspection",
      instruction: "Inspect this person's connected account",
      payload: {
        tool: "github_repo_inspect",
        repo: "zooka-ai/platform",
        paths: [],
      },
      ...extra,
    })
  );
}

async function reserve() {
  const result = await asActor(actorA, () =>
    reserveWorkspaceUsage({ ...actorA, event: "agent_run", limit: 10 })
  );
  if (!result.allowed) {
    throw new Error("fixture_reservation_denied");
  }
  return result.reservationId;
}

async function claimAndAdmit(
  taskId: string,
  limit = 10,
  agentId = AGENT,
  openAttempt = false
) {
  return asActor(actorA, async () => {
    const claim = await claimTask({ ...agent, id: agentId } as never, taskId);
    if (!claim.ok) {
      return { ok: false as const, error: claim.error };
    }
    const admission = await reserveTaskAgentUsage({
      ...actorA,
      taskId,
      agentId,
      limit,
    });
    if (!admission.ok) {
      throw new Error(admission.error);
    }
    if (openAttempt) {
      const started = await startExecution({
        organizationId: ORG,
        taskId,
        agentId,
        tool: "github_repo_inspect",
        attempt: 1,
      });
      if (!started.ok) {
        throw new Error(started.error);
      }
    }
    return admission;
  });
}

beforeAll(async () => {
  if (nativeUrl) {
    const url = new URL(nativeUrl);
    if (
      url.hostname !== "127.0.0.1" ||
      !url.pathname.startsWith("/zooka_personal_worker_fixture_")
    ) {
      throw new Error("disposable_local_worker_database_required");
    }
    native = postgres(nativeUrl, { max: 5, onnotice: () => undefined });
    database = postgresDrizzle(native);
    exec = (statement) => requireTestValue(native).unsafe(statement);
  } else {
    pg = new PGlite();
    database = embeddedDrizzle(pg) as unknown as typeof database;
    exec = (statement) => requireTestValue(pg).exec(statement);
  }
  state.service = database;
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  vi.stubEnv(
    "WORKSPACE_SECRETS_ENCRYPTION_KEY",
    Buffer.alloc(32, 19).toString("base64")
  );
  await exec(
    'create table "Organization" (id uuid primary key); create table "User" (id uuid primary key);'
  );
  await exec(
    'create role zooka_runtime nologin nosuperuser nobypassrls; create table "OrganizationMember" ("organizationId" uuid, "userId" uuid, role text, primary key ("organizationId", "userId")); create table "UsageEvent" (id uuid primary key default gen_random_uuid(), "organizationId" uuid not null, "userId" uuid not null, event varchar(64), quantity integer default 1, "createdAt" timestamp default now());'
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
    "pending/0042_project_documents.sql",
    "pending/0043_browser_sessions.sql",
    "pending/0034_agent_execution.sql",
    "pending/0035_worker_lease_and_scheduler.sql",
    "pending/0070_agent_permissions.sql",
  ]) {
    await exec(migration(name));
  }
  await exec(
    `insert into "AgentTask" (id, "organizationId", title, instruction, "createdBy", payload) values ('${LEGACY}','${ORG}','Legacy row','Legacy account evidence','user:aaaaaaaa','{"tool":"github_repo_inspect"}');`
  );
  await exec(migration("pending/0083_task_actor_identity.sql"));
  await exec(migration("pending/0083_task_actor_identity.sql"));
  await exec(
    'create role anon nologin; create role authenticated nologin; grant all on "BrowserSession", "BrowserEvent", "BrowserEvidence" to public, anon, authenticated;'
  );
  await exec(migration("pending/0084_personal_browser_sessions.sql"));
  await exec(migration("pending/0084_personal_browser_sessions.sql"));
  // Fixture grants reproduce app/runtime access without changing migration privileges.
  await exec(
    'grant usage on schema public to zooka_runtime, zooka_app; grant select, insert, update, delete on "OrganizationMember", "UsageEvent", "AgentTask", "AgentSchedule", "AgentApproval", "AgentDecision", "AgentIdentity", "AgentExecution" to zooka_runtime, zooka_app; create policy fixture_schedule_org on "AgentSchedule" for all using ("organizationId"=current_setting(\'app.organization_id\',true)) with check ("organizationId"=current_setting(\'app.organization_id\',true));'
  );
  await exec(
    'grant select, insert, update, delete on "BrowserSession", "BrowserEvent", "BrowserEvidence" to zooka_runtime, zooka_app;'
  );
}, 60_000);

beforeEach(async () => {
  state.runtime.mockReset();
  state.runtime.mockImplementation(() => {
    throw new Error("unexpected_browser_io");
  });
  await exec(
    'delete from "BrowserEvent"; delete from "BrowserEvidence"; delete from "BrowserSession";'
  );
  await exec('delete from "WorkspaceSecret";');
  await exec(
    `insert into "Organization" values ('${ORG}') on conflict do nothing; insert into "User" values ('${A}'),('${B}') on conflict do nothing;`
  );
  await exec(
    'delete from "AgentExecution"; delete from "AgentApproval"; delete from "AgentDecision"; delete from "AgentTask"; delete from "AgentSchedule"; delete from "AgentIdentity"; delete from "UsageEvent"; delete from "OrganizationMember";'
  );
  await exec(
    `insert into "OrganizationMember" values ('${ORG}','${A}','owner'),('${ORG}','${B}','member'); insert into "AgentIdentity" (id,"organizationId",slug,"displayName",role,"keyHash") values ('${AGENT}','${ORG}','worker-a','Worker A','worker','synthetic-a'),('${OTHER_AGENT}','${ORG}','worker-b','Worker B','worker','synthetic-b');`
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  state.service = null;
  await native?.end();
  await pg?.close();
});

describe("0084 personal browser sessions", () => {
  async function sessionFor(ownerId = A) {
    return asActor({ organizationId: ORG, userId: ownerId }, () =>
      createSession({ organizationId: ORG, ownerId })
    );
  }

  it("applies twice, preserves legacy owners and revokes direct public table access", async () => {
    await exec(
      `insert into "BrowserSession" ("organizationId","ownerId","currentUrl") values ('${ORG}','${AGENT}','https://synthetic.invalid/legacy');`
    );
    await exec(migration("pending/0084_personal_browser_sessions.sql"));
    expect(
      (await query('select "ownerId" from "BrowserSession"'))[0].ownerId
    ).toBe(AGENT);
    expect(await asActor(actorA, () => listSessions(ORG, A))).toEqual([]);
    for (const role of ["anon", "authenticated"]) {
      const grants = await query(
        `select has_table_privilege('${role}','"BrowserSession"','SELECT') as sessions, has_table_privilege('${role}','"BrowserEvent"','SELECT') as events, has_table_privilege('${role}','"BrowserEvidence"','SELECT') as evidence`
      );
      expect(grants[0]).toEqual({
        sessions: false,
        events: false,
        evidence: false,
      });
    }
  });

  it.each([false, true])(
    "refuses rollback without weakening isolation when populated=%s",
    async (populated) => {
      const session = populated ? await sessionFor() : null;
      const policiesBefore = await query(
        `select tablename, policyname, permissive, qual, with_check from pg_policies where policyname in ('BrowserSession_personal_owner','BrowserEvent_personal_owner','BrowserEvidence_personal_owner') order by tablename`
      );
      await expect(
        exec(migration("pending/0084_personal_browser_sessions.down.sql"))
      ).rejects.toThrow("forward_only");
      expect(
        await query(
          `select tablename, policyname, permissive, qual, with_check from pg_policies where policyname in ('BrowserSession_personal_owner','BrowserEvent_personal_owner','BrowserEvidence_personal_owner') order by tablename`
        )
      ).toEqual(policiesBefore);
      expect(
        (
          await query(
            `select relrowsecurity, relforcerowsecurity from pg_class where relname in ('BrowserSession','BrowserEvent','BrowserEvidence')`
          )
        ).every((row) => row.relrowsecurity && row.relforcerowsecurity)
      ).toBe(true);
      expect(
        (
          await query(
            `select has_table_privilege('authenticated','"BrowserSession"','SELECT') as exposed`
          )
        )[0].exposed
      ).toBe(false);
      if (session) {
        expect(
          await asActor(actorB, () => getSession(ORG, session.id, B))
        ).toBeNull();
        expect(
          await asActor(actorA, () => getSession(ORG, session.id, A))
        ).not.toBeNull();
      }
    }
  );

  it.each(["zooka_runtime", "zooka_app"])(
    "blocks same-workspace %s reads and writes to another actor's browser evidence",
    async (role) => {
      const session = await sessionFor();
      await asActor(actorA, () =>
        appendEvent({
          organizationId: ORG,
          ownerId: A,
          sessionId: session.id,
          kind: "read",
          detail: { private: "actor-a" },
        })
      );
      await asActor(actorA, () =>
        recordEvidence({
          organizationId: ORG,
          ownerId: A,
          sessionId: session.id,
          label: "private",
          path: "/synthetic/actor-a.png",
          url: "https://synthetic.invalid/private",
          title: "Actor A",
          bytes: 12,
        })
      );
      for (const table of [
        "BrowserSession",
        "BrowserEvent",
        "BrowserEvidence",
      ]) {
        const own = await asActor(
          actorA,
          async () =>
            normalize(
              await (await import("@/lib/db/queries")).db.execute(
                sql.raw(`select * from "${table}"`)
              )
            ),
          role
        );
        const other = await asActor(
          actorB,
          async () =>
            normalize(
              await (await import("@/lib/db/queries")).db.execute(
                sql.raw(`select * from "${table}"`)
              )
            ),
          role
        );
        expect(own).toHaveLength(1);
        expect(other).toHaveLength(0);
      }
      await expect(
        asActor(
          actorB,
          async () =>
            (await import("@/lib/db/queries")).db.execute(
              sql`insert into "BrowserEvent" ("organizationId","sessionId",seq,kind) values (${ORG},${session.id},2,'forged')`
            ),
          role
        )
      ).rejects.toThrow();
      await expect(
        asActor(
          actorB,
          async () =>
            (await import("@/lib/db/queries")).db.execute(
              sql`insert into "BrowserEvidence" ("organizationId","sessionId",label,path) values (${ORG},${session.id},'forged','/synthetic/forged.png')`
            ),
          role
        )
      ).rejects.toThrow();
      await expect(
        asActor(
          actorA,
          async () =>
            (await import("@/lib/db/queries")).db.execute(
              sql`update "BrowserSession" set "ownerId"=${B} where id=${session.id}`
            ),
          role
        )
      ).rejects.toThrow();
      await exec(`delete from "OrganizationMember" where "userId"='${A}'`);
      expect(
        await asActor(actorA, () => listEvidence(ORG, session.id, A), role)
      ).toEqual([]);
    }
  );

  it("keeps explicit owner and membership predicates effective on privileged reads and writes", async () => {
    const a = await sessionFor(A);
    const b = await sessionFor(B);
    await asActor(actorA, () =>
      appendEvent({
        organizationId: ORG,
        ownerId: A,
        sessionId: a.id,
        kind: "read",
      })
    );
    await asActor(actorA, () =>
      recordEvidence({
        organizationId: ORG,
        ownerId: A,
        sessionId: a.id,
        label: "a",
        path: "/synthetic/a.png",
        url: null,
        title: null,
        bytes: 1,
      })
    );
    expect(await admin(() => getSession(ORG, a.id, B))).toBeNull();
    expect(
      (await admin(() => listSessions(ORG, B))).map((row) => row.id)
    ).toEqual([b.id]);
    expect(await admin(() => listEvents(ORG, a.id, B))).toEqual([]);
    expect(await admin(() => listEvidence(ORG, a.id, B))).toEqual([]);
    await expect(
      admin(() =>
        appendEvent({
          organizationId: ORG,
          ownerId: B,
          sessionId: a.id,
          kind: "forged",
        })
      )
    ).rejects.toThrow("session_not_found");
    await expect(
      admin(() =>
        recordEvidence({
          organizationId: ORG,
          ownerId: B,
          sessionId: a.id,
          label: "forged",
          path: "/synthetic/forged.png",
          url: null,
          title: null,
          bytes: 1,
        })
      )
    ).rejects.toThrow("session_not_found");
    await exec(`delete from "OrganizationMember" where "userId"='${A}'`);
    expect(await admin(() => getSession(ORG, a.id, A))).toBeNull();
    expect(await admin(() => listEvidence(ORG, a.id, A))).toEqual([]);
  });

  it.each(["member", "admin", "owner"])(
    "refuses another %s before runtime input, control, recovery or expiry",
    async (role) => {
      const session = await sessionFor();
      const caller = { organizationId: ORG, userId: B, role };
      await expect(
        admin(() =>
          controlSession({
            caller,
            sessionId: session.id,
            action: "start",
          })
        )
      ).rejects.toThrow("session_not_found");
      await expect(
        admin(() =>
          applyInput({
            caller,
            sessionId: session.id,
            generation: "synthetic-other-generation",
            command: { kind: "type", text: "synthetic" },
          })
        )
      ).rejects.toThrow("session_not_found");
      await expect(
        admin(() => recoverSession({ caller, sessionId: session.id }))
      ).rejects.toThrow("session_not_found");
      await expect(
        admin(() => expireSession(ORG, session.id, B))
      ).rejects.toThrow("session_not_found");
      expect(state.runtime).not.toHaveBeenCalled();
    }
  );

  it("validates the exact task actor and rejects missing or revoked human provenance", async () => {
    const otherTask = await taskFor(B);
    await expect(
      admin(() =>
        createSession({
          organizationId: ORG,
          ownerId: A,
          taskId: otherTask.id,
        })
      )
    ).rejects.toThrow("session_task_not_authorized");
    await expect(
      admin(() =>
        createSession({ organizationId: ORG, ownerId: "agent:legacy" })
      )
    ).rejects.toThrow("session_actor_required");
    await exec(`delete from "OrganizationMember" where "userId"='${A}'`);
    await expect(
      admin(() => createSession({ organizationId: ORG, ownerId: A }))
    ).rejects.toThrow("session_actor_not_authorized");
    expect(state.runtime).not.toHaveBeenCalled();
  });
});

describe("0083 actor persistence and evidence isolation", () => {
  it("is additive, nullable and applies twice without guessing legacy ownership", async () => {
    await exec(
      `insert into "AgentTask" (id,"organizationId",title,instruction,"createdBy",payload) values ('${LEGACY}','${ORG}','Old task','Old instructions','user:${A}','{"tool":"github_repo_inspect","userId":"${A}"}');`
    );
    await exec(migration("pending/0083_task_actor_identity.sql"));
    const row = (
      await query(
        `select "actorUserId", "createdBy", payload from "AgentTask" where id='${LEGACY}'`
      )
    )[0];
    expect(row.actorUserId).toBeNull();
    expect(row.createdBy).toBe(`user:${A}`);
    expect(
      await asActor(actorA, () =>
        getTask({ organizationId: ORG, taskId: LEGACY })
      )
    ).toBeNull();
  });

  it("preserves full colliding-prefix actors and filters application reads even with a privileged connection", async () => {
    const a = await taskFor(A);
    const b = await taskFor(B);
    expect(a.createdBy).toBe(b.createdBy);
    expect(a.actorUserId).toBe(A);
    expect(b.actorUserId).toBe(B);
    expect(
      await admin(() =>
        getTask({ organizationId: ORG, taskId: a.id, viewerUserId: B })
      )
    ).toBeNull();
    expect(
      (
        await admin(() => listTasks({ organizationId: ORG, viewerUserId: B }))
      ).map((row) => row.id)
    ).toEqual([b.id]);
    expect(
      (
        await admin(() =>
          listTaskPage({ organizationId: ORG, viewerUserId: A })
        )
      ).tasks.map((row) => row.id)
    ).toEqual([a.id]);
  });

  it("parks only the selected actor's pending task even through a privileged database handle", async () => {
    const a = await taskFor(A);
    expect(
      await admin(() =>
        failPendingTask({
          organizationId: ORG,
          taskId: a.id,
          viewerUserId: B,
          status: "blocked",
          reason: "wrong actor",
        })
      )
    ).toBeNull();
    expect(
      await admin(() =>
        failPendingTask({
          organizationId: ORG,
          taskId: a.id,
          viewerUserId: null,
          status: "blocked",
          reason: "agent key",
        })
      )
    ).toBeNull();
    const parked = await asActor(actorA, () =>
      failPendingTask({
        organizationId: ORG,
        taskId: a.id,
        viewerUserId: A,
        status: "blocked",
        reason: "no_eligible_agent_identity",
      })
    );
    expect(parked?.status).toBe("blocked");
    expect(
      await asActor(actorA, () =>
        failPendingTask({
          organizationId: ORG,
          taskId: a.id,
          viewerUserId: A,
          status: "blocked",
          reason: "repeat",
        })
      )
    ).toBeNull();
  });

  it.each(["zooka_runtime", "zooka_app"])(
    "blocks direct same-workspace %s reads of A's task and linked records by B",
    async (role) => {
      const a = await taskFor(A);
      await exec(
        `insert into "AgentExecution" ("taskId","organizationId",tool,"resultSummary") values ('${a.id}','${ORG}','github_repo_inspect','private-summary'); insert into "AgentApproval" ("taskId","organizationId",reason) values ('${a.id}','${ORG}','private-approval'); insert into "AgentDecision" ("taskId","organizationId",title,body) values ('${a.id}','${ORG}','private-title','private-evidence');`
      );
      for (const table of [
        "AgentTask",
        "AgentExecution",
        "AgentApproval",
        "AgentDecision",
      ]) {
        const own = await asActor(
          actorA,
          async () =>
            normalize(
              await (await import("@/lib/db/queries")).db.execute(
                sql.raw(`select * from "${table}"`)
              )
            ),
          role
        );
        const other = await asActor(
          actorB,
          async () =>
            normalize(
              await (await import("@/lib/db/queries")).db.execute(
                sql.raw(`select * from "${table}"`)
              )
            ),
          role
        );
        expect(own).toHaveLength(1);
        expect(other).toHaveLength(0);
      }
      await exec(`delete from "OrganizationMember" where "userId"='${A}'`);
      expect(
        await asActor(
          actorA,
          () => getTask({ organizationId: ORG, taskId: a.id }),
          role
        )
      ).toBeNull();
    }
  );

  it("returns only dispatch metadata and enforces exact agent assignment", async () => {
    const task = await taskFor(A, { ownerAgentId: AGENT });
    const meta = await getTaskDispatchMetadata({
      organizationId: ORG,
      taskId: task.id,
      agentId: AGENT,
    });
    expect(Object.keys(requireTestValue(meta)).sort()).toEqual([
      "actorUserId",
      "id",
      "organizationId",
      "ownerAgentId",
    ]);
    expect(
      await getTaskDispatchMetadata({
        organizationId: ORG,
        taskId: task.id,
        agentId: OTHER_AGENT,
      })
    ).toBeNull();
    expect(
      await getTaskDispatchMetadata({
        organizationId: OTHER_ORG,
        taskId: task.id,
        agentId: AGENT,
      })
    ).toBeNull();
    expect(
      await nextTaskDispatchMetadata({
        organizationId: ORG,
        agentId: OTHER_AGENT,
      })
    ).toBeNull();
    expect(
      (
        await nextTaskDispatchMetadata({
          organizationId: ORG,
          agentId: AGENT,
        })
      )?.id
    ).toBe(task.id);
  });

  it("copies only a schedule's stored actor into each materialized occurrence", async () => {
    const created = await asActor(actorA, () =>
      createSchedule({
        organizationId: ORG,
        actorUserId: A,
        title: "Inspect account",
        instruction: "Inspect my own connection",
        tool: "github_repo_inspect",
        cronExpression: "*/10 * * * *",
      })
    );
    if ("error" in created) {
      throw new Error(created.error);
    }
    await exec(
      `update "AgentSchedule" set "nextRunAt"=now()-interval '1 minute' where id='${created.id}'`
    );
    await asActor(actorA, () =>
      materialiseDueSchedules({ organizationId: ORG })
    );
    const rows = await query(
      `select "actorUserId" from "AgentTask" where "scheduleId"='${created.id}'`
    );
    expect(rows).toEqual([{ actorUserId: A }]);
    expect(
      await admin(() =>
        getSchedule({
          organizationId: ORG,
          scheduleId: created.id,
          viewerUserId: B,
        })
      )
    ).toBeNull();
    expect(await admin(() => listSchedules(ORG, 50, B))).toHaveLength(0);
    expect(
      await admin(() =>
        scheduleHistory({
          organizationId: ORG,
          scheduleId: created.id,
          viewerUserId: B,
        })
      )
    ).toHaveLength(0);
    expect(
      await admin(() =>
        updateSchedule({
          organizationId: ORG,
          scheduleId: created.id,
          viewerUserId: B,
          patch: { tool: "connector_read" },
        })
      )
    ).toBeNull();
    expect(
      await asActor(actorB, () =>
        getSchedule({ organizationId: ORG, scheduleId: created.id })
      )
    ).toBeNull();
  });

  it("refuses shared-key claim/report of personal tasks even with RLS bypassed by the fixture owner", async () => {
    const task = await taskFor();
    expect(
      await admin(() => claimTask(agent as never, task.id, null))
    ).toMatchObject({ ok: false, error: "task_not_found" });
    await claimAndAdmit(task.id);
    expect(
      await admin(() =>
        reportTask(agent as never, {
          taskId: task.id,
          status: "completed",
          evidence: "forged private report",
          viewerUserId: null,
        })
      )
    ).toBeNull();
    expect(
      (await query(`select status from "AgentTask" where id='${task.id}'`))[0]
        .status
    ).toBe("in_progress");
  });

  it("preserves explicitly internal actorless work while hiding ambiguous legacy work from queue selection", async () => {
    await admin(() =>
      createTask({
        organizationId: ORG,
        title: "Ambiguous old task",
        instruction: "No reliable actor",
        payload: { tool: "github_repo_inspect" },
      })
    );
    const operational = await admin(() =>
      createTask({
        organizationId: ORG,
        title: "Internal readiness",
        instruction: "Read workspace readiness",
        payload: { tool: "workspace_readiness_inspect", label: "Ready" },
      })
    );
    expect(
      (
        await nextTaskDispatchMetadata({
          organizationId: ORG,
          agentId: AGENT,
        })
      )?.id
    ).toBe(operational.id);
    expect(
      (await asActor(actorB, () => listTasks({ organizationId: ORG }))).map(
        (row) => row.id
      )
    ).toEqual([operational.id]);
  });

  it("binds approval to the task command and permits only the actor to decide it", async () => {
    const task = await taskFor();
    const request = {
      organizationId: ORG,
      taskId: task.id,
      permissions: ["update"] as ["update"],
      tool: "browser_task_run",
      payload: {
        startUrl: "https://example.test",
        steps: [{ action: "type", text: "A" }],
      },
    };
    const first = await asActor(actorA, () =>
      requestTaskApproval(agent, request)
    );
    if (!("approvalId" in first) || !first.approvalId) {
      throw new Error("missing_approval");
    }
    expect(
      await admin(() =>
        decideApproval({
          organizationId: ORG,
          approvalId: requireTestValue(first.approvalId),
          decision: "approved",
          decidedBy: B,
          viewerUserId: B,
        })
      )
    ).toBeNull();
    await asActor(actorA, () =>
      decideApproval({
        organizationId: ORG,
        approvalId: requireTestValue(first.approvalId),
        decision: "approved",
        decidedBy: A,
        viewerUserId: A,
      })
    );
    expect(
      await asActor(actorA, () => requestTaskApproval(agent, request))
    ).toMatchObject({ outcome: "approved" });
    expect(
      await asActor(actorA, () =>
        requestTaskApproval(agent, {
          ...request,
          payload: {
            ...request.payload,
            steps: [{ action: "type", text: "B" }],
          },
        })
      )
    ).toMatchObject({ outcome: "pending" });
  });
});

describe("one durable Agent admission per task", () => {
  it("reuses a transferred reservation and a retried task without another charge", async () => {
    const reservationId = await reserve();
    const task = await taskFor(A, { agentUsageReservationId: reservationId });
    expect(await claimAndAdmit(task.id)).toMatchObject({
      ok: true,
      reused: true,
      reservationId,
    });
    await exec(`update "AgentTask" set status='failed' where id='${task.id}'`);
    await asActor(actorA, () =>
      retryTask({
        organizationId: ORG,
        taskId: task.id,
        by: A,
        reason: "Retry the same work",
      })
    );
    expect(await claimAndAdmit(task.id)).toMatchObject({
      ok: true,
      reused: true,
      reservationId,
    });
    expect(await countUsage()).toBe(1);
  });

  it("refuses another actor's or a wrong-kind reservation at trusted task creation", async () => {
    const reservationId = await reserve();
    await expect(
      taskFor(B, { agentUsageReservationId: reservationId })
    ).rejects.toThrow("task_admission_invalid");
    await exec(
      `update "UsageEvent" set event='chat_message' where id='${reservationId}'`
    );
    await expect(
      taskFor(A, { agentUsageReservationId: reservationId })
    ).rejects.toThrow("task_admission_invalid");
    expect(await query('select id from "AgentTask"')).toHaveLength(0);
  });

  it("revalidates the exact stored proof at dispatch and rolls back a forged usage event", async () => {
    const reservationId = await reserve();
    const task = await taskFor(A, { agentUsageReservationId: reservationId });
    await exec(
      `update "UsageEvent" set "userId"='${B}' where id='${reservationId}'`
    );
    await expect(claimAndAdmit(task.id)).rejects.toThrow(
      "task_admission_invalid"
    );
    expect(
      (await query(`select status from "AgentTask" where id='${task.id}'`))[0]
        .status
    ).toBe("pending");
    expect(await query('select id from "AgentExecution"')).toHaveLength(0);
  });

  it("atomically admits only one concurrent claimant selected from the same metadata", async () => {
    const task = await taskFor();
    const choices = await Promise.all(
      [AGENT, OTHER_AGENT].map((agentId) =>
        nextTaskDispatchMetadata({ organizationId: ORG, agentId })
      )
    );
    expect(choices.map((row) => row?.id)).toEqual([task.id, task.id]);
    const outcomes = await Promise.all([
      claimAndAdmit(task.id, 10, AGENT),
      claimAndAdmit(task.id, 10, OTHER_AGENT),
    ]);
    expect(outcomes.filter((row) => row.ok)).toHaveLength(1);
    expect(await countUsage()).toBe(1);
  });

  it("rolls back the claim and charges nothing when the quota reservation fails", async () => {
    const task = await taskFor();
    await expect(claimAndAdmit(task.id, 0)).rejects.toThrow(
      "agent_run_quota_exceeded"
    );
    expect(
      (
        await query(
          `select status,"agentUsageReservationId" from "AgentTask" where id='${task.id}'`
        )
      )[0]
    ).toEqual({ status: "pending", agentUsageReservationId: null });
    expect(await countUsage()).toBe(0);
  });

  it("retains a Chat void while any shared task is pending and releases only after both safe cancellations", async () => {
    const reservationId = await reserve();
    const first = await taskFor(A, { agentUsageReservationId: reservationId });
    const second = await taskFor(A, { agentUsageReservationId: reservationId });
    await asActor(actorA, () =>
      settleWorkspaceUsageReservation({
        organizationId: ORG,
        reservationId,
        outcome: "void",
      })
    );
    expect(await countUsage()).toBe(1);
    await asActor(actorA, () =>
      cancelTask({
        organizationId: ORG,
        taskId: first.id,
        by: A,
        reason: "Cancel before work",
      })
    );
    expect(await countUsage()).toBe(1);
    await asActor(actorA, () =>
      cancelTask({
        organizationId: ORG,
        taskId: second.id,
        by: A,
        reason: "Cancel before work",
      })
    );
    expect(await countUsage()).toBe(0);
    expect(
      (await query('select "agentUsageReservationId" from "AgentTask"')).every(
        (row) => row.agentUsageReservationId === null
      )
    ).toBe(true);
  });

  it("keeps a billed Chat run and any committed worker attempt after cancellation", async () => {
    const reservationId = await reserve();
    const task = await taskFor(A, { agentUsageReservationId: reservationId });
    await asActor(actorA, () =>
      settleWorkspaceUsageReservation({
        organizationId: ORG,
        reservationId,
        outcome: "keep",
      })
    );
    await asActor(actorA, () =>
      cancelTask({
        organizationId: ORG,
        taskId: task.id,
        by: A,
        reason: "Later cancellation",
      })
    );
    expect(await countUsage()).toBe(1);
    const running = await taskFor();
    await claimAndAdmit(running.id, 10, AGENT, true);
    const [{ agentUsageReservationId: attemptReservation }] = await query(
      `select "agentUsageReservationId" from "AgentTask" where id='${running.id}'`
    );
    await asActor(actorA, () =>
      settleWorkspaceUsageReservation({
        organizationId: ORG,
        reservationId: String(attemptReservation),
        outcome: "void",
      })
    );
    await asActor(actorA, () =>
      cancelTask({
        organizationId: ORG,
        taskId: running.id,
        by: A,
        reason: "Stop the attempt",
      })
    );
    expect(await countUsage()).toBe(2);
  });

  it("serializes a live transfer against Chat void on native PostgreSQL", async () => {
    // PGlite has one connection, so this exact lock race is exercised by the
    // same suite with ZOOKA_TEST_WORKER_ACTOR_PG_URL in the native fixture.
    if (!native) {
      return;
    }
    const reservationId = await reserve();
    let inserted!: () => void;
    let release!: () => void;
    const insertedPromise = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    const releasePromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transfer = asActor(actorA, async () => {
      const task = await createTask({
        organizationId: ORG,
        actorUserId: A,
        title: "Queued",
        instruction: "Inspect the account",
        payload: { tool: "github_repo_inspect" },
        agentUsageReservationId: reservationId,
      });
      inserted();
      await releasePromise;
      return task;
    });
    await insertedPromise;
    const settle = asActor(actorA, () =>
      settleWorkspaceUsageReservation({
        organizationId: ORG,
        reservationId,
        outcome: "void",
      })
    );
    release();
    const [task] = await Promise.all([transfer, settle]);
    expect(await countUsage()).toBe(1);
    expect(
      (
        await query(
          `select "agentUsageReservationId", "agentUsageReleaseRequested" from "AgentTask" where id='${task.id}'`
        )
      )[0]
    ).toEqual({
      agentUsageReservationId: reservationId,
      agentUsageReleaseRequested: true,
    });
  });

  it("orders claim, cancellation and Chat void without deadlocking or releasing a committed attempt", async () => {
    if (!native) {
      return;
    }
    const reservationId = await reserve();
    const task = await taskFor(A, { agentUsageReservationId: reservationId });
    let claimed!: () => void;
    let release!: () => void;
    const claimedPromise = new Promise<void>((resolve) => {
      claimed = resolve;
    });
    const releasePromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const attempt = asActor(actorA, async () => {
      expect((await claimTask(agent as never, task.id)).ok).toBe(true);
      claimed();
      await releasePromise;
      expect(
        (
          await reserveTaskAgentUsage({
            ...actorA,
            taskId: task.id,
            agentId: AGENT,
            limit: 10,
          })
        ).ok
      ).toBe(true);
      await startExecution({
        organizationId: ORG,
        taskId: task.id,
        agentId: AGENT,
        tool: "github_repo_inspect",
        attempt: 1,
      });
    });
    await claimedPromise;
    const cancel = asActor(actorA, () =>
      cancelTask({
        organizationId: ORG,
        taskId: task.id,
        by: A,
        reason: "Stop during admission",
      })
    );
    const settle = asActor(actorA, () =>
      settleWorkspaceUsageReservation({
        organizationId: ORG,
        reservationId,
        outcome: "void",
      })
    );
    release();
    await Promise.all([attempt, cancel, settle]);
    expect(await countUsage()).toBe(1);
    expect(await query('select id from "AgentExecution"')).toHaveLength(1);
    expect(
      (await query(`select status from "AgentTask" where id='${task.id}'`))[0]
        .status
    ).toBe("cancelled");
  });
});

describe("named secret value provenance", () => {
  it("changes personal ownership only when a trusted actor writes a new secret value", async () => {
    await asActor(actorA, () =>
      createWorkspaceSecret({
        organizationId: ORG,
        name: "GITHUB_KEY",
        createdBy: A,
        value: "synthetic_actor_a",
      })
    );
    expect(
      await asActor(actorA, () =>
        getPersonalWorkspaceSecretValue(ORG, "GITHUB_KEY", A)
      )
    ).toBe("synthetic_actor_a");
    expect(
      await asActor(actorB, () =>
        getPersonalWorkspaceSecretValue(ORG, "GITHUB_KEY", B)
      )
    ).toBeNull();
    await asActor(actorB, () =>
      rotateWorkspaceSecret(ORG, "GITHUB_KEY", "synthetic_actor_b", B)
    );
    expect(
      await asActor(actorA, () =>
        getPersonalWorkspaceSecretValue(ORG, "GITHUB_KEY", A)
      )
    ).toBeNull();
    expect(
      await asActor(actorB, () =>
        getPersonalWorkspaceSecretValue(ORG, "GITHUB_KEY", B)
      )
    ).toBe("synthetic_actor_b");
    expect(
      (
        await query(
          'select "createdBy", "lastModifiedBy" from "WorkspaceSecret"'
        )
      )[0]
    ).toEqual({ createdBy: A, lastModifiedBy: B });
  });

  it("never adopts a legacy named secret from creator labels or timestamps and refuses before provider I/O", async () => {
    const ciphertext = encryptWorkspaceSecret(
      "synthetic_legacy_value",
      ORG,
      "GITHUB_KEY"
    );
    await admin(async () => {
      const { db } = await import("@/lib/db/queries");
      await db.execute(
        sql`insert into "WorkspaceSecret" ("organizationId",name,"encryptedValue","createdBy") values (${ORG},'GITHUB_KEY',${ciphertext},${A})`
      );
    });
    await exec(migration("pending/0083_task_actor_identity.sql"));
    expect(
      (await query('select "lastModifiedBy" from "WorkspaceSecret"'))[0]
        .lastModifiedBy
    ).toBeNull();
    const provider = vi.fn(async () => Response.json({}));
    const outcome = await githubRepoProbe.run({
      organizationId: ORG,
      agentId: AGENT,
      taskId: LEGACY,
      actor: actorA,
      runDb: bindIntegrationActor(actorA, (work) => asActor(actorA, work)),
      payload: { repo: "zooka-ai/platform", secretName: "GITHUB_KEY" },
      signal: new AbortController().signal,
      fetchImpl: provider,
    });
    expect(outcome).toMatchObject({ ok: false, error: "credential_missing" });
    expect(outcome.summary).toContain("Save this named secret again");
    expect(provider).not.toHaveBeenCalled();
  });
});
