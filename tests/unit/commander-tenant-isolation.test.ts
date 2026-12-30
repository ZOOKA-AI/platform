import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, test, vi } from "vitest";
import { applyTaskActorFixture } from "../helpers/task-actor-schema";
import { schema } from "./drizzle-fixture";
import { requireTestFixture } from "./require-test-fixture";

/**
 * Cross-tenant isolation for the agent command center, on a real PostgreSQL
 * engine (PGlite) against the real schema and the real query functions.
 *
 * This exists because the tables were created without an organisation column,
 * so listTasks/listDecisions/listDeployments/listAgents read the whole table and
 * claimTask would hand any pending task to any agent that asked first. The tests
 * below are the four questions that matter:
 *
 *   can B see A's rows?              no
 *   can B claim A's task?            no
 *   can B report on A's task?        no
 *   does a valid key widen scope?    no, it is pinned to its organisation
 */

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/queries", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async (
    organizationId: string,
    runDb: <Result>(work: () => Promise<Result>) => Promise<Result>
  ) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(organizationId, ORG_A);
    return runDb(async () => ({ isPaid: true, plan: "pro" }));
  },
}));

const CENTER = "@/lib/agents/command-center";
let center: typeof import("@/lib/agents/command-center");
let runTask: typeof import("@/lib/agents/worker").runTask;
let pg: PGlite;

const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "10000000-0000-4000-8000-000000000002";
const USER_A = "20000000-0000-4000-8000-000000000001";

function sqlFile(name: string) {
  return readFileSync(join(process.cwd(), "lib/db/migrations", name), "utf8");
}

async function apply(sql: string) {
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await pg.exec(statement);
    }
  }
}

beforeAll(async () => {
  pg = new PGlite();
  await apply(sqlFile("0027_agent_command_center.sql"));
  await apply(sqlFile("pending/0028_agent_tenant_scope.sql"));
  await apply(sqlFile("pending/0033_decision_audit_uniqueness.sql"));
  await apply(sqlFile("pending/0038_schedule_and_agent_model.sql"));
  await apply(sqlFile("pending/0039_launch_plan.sql"));
  await apply(sqlFile("pending/0040_agent_tools_and_instructions.sql"));
  await apply(sqlFile("pending/0041_workspace_projects.sql"));
  await apply(sqlFile("pending/0070_agent_permissions.sql"));
  await applyTaskActorFixture(pg);
  holder.db = drizzle(pg, { schema });
  center = (await import(
    CENTER
  )) as typeof import("@/lib/agents/command-center");
  ({ runTask } = await import("@/lib/agents/worker"));
});

afterAll(async () => {
  await pg?.close();
});

beforeEach(async () => {
  await pg.query(
    'insert into "Organization" (id) values ($1), ($2) on conflict do nothing',
    [ORG_A, ORG_B]
  );
  await pg.query('insert into "User" (id) values ($1) on conflict do nothing', [
    USER_A,
  ]);
  await pg.query(
    'insert into "OrganizationMember" ("organizationId", "userId", role) values ($1, $2, \'owner\') on conflict do nothing',
    [ORG_A, USER_A]
  );
  for (const table of [
    "AgentApproval",
    "AgentDecision",
    "AgentDeployment",
    "AgentTask",
    "AgentIdentity",
  ]) {
    await pg.exec(`delete from "${table}"`);
  }
});

async function register(organizationId: string, slug: string) {
  return center.registerAgent({
    organizationId,
    slug,
    displayName: `${slug} agent`,
    role: "worker",
  });
}

function bearer(key: string) {
  return new Request("https://zooka.test/api/agents/status", {
    headers: { authorization: `Bearer ${key}` },
  });
}

test("the migration is idempotent and fails loudly if a table is left unscoped", async () => {
  const columns = await pg.query<{ table_name: string }>(
    `select table_name from information_schema.columns
     where table_schema='public' and column_name='organizationId'
       and table_name in ('AgentIdentity','AgentTask','AgentDecision','AgentApproval','AgentDeployment')`
  );
  assert.equal(columns.rows.length, 5);
  await apply(sqlFile("pending/0028_agent_tenant_scope.sql"));
  await apply(sqlFile("pending/0033_decision_audit_uniqueness.sql"));
});

test("a valid agent key is pinned to its own organisation", async () => {
  const a = await register(ORG_A, "alpha-worker");
  const resolved = await center.authenticateAgent(bearer(a.key));
  assert.ok(resolved);
  assert.equal(
    resolved.organizationId,
    ORG_A,
    "the key carries the organisation, nothing else"
  );

  const stranger = await center.authenticateAgent(bearer("zk_not_a_real_key"));
  assert.equal(stranger, null);
});

test("B cannot list A's tasks, and A still sees its own", async () => {
  const a = await register(ORG_A, "alpha-worker");
  const b = await register(ORG_B, "beta-worker");
  await center.createTask({
    organizationId: ORG_A,
    title: "deploy the alpha service",
    instruction: "only alpha may see this",
  });
  await center.createTask({
    organizationId: ORG_B,
    title: "beta housekeeping",
    instruction: "beta only",
  });

  const forA = await center.listTasks({ organizationId: ORG_A });
  const forB = await center.listTasks({ organizationId: ORG_B });
  assert.deepEqual(
    forA.map((t) => t.title),
    ["deploy the alpha service"]
  );
  assert.deepEqual(
    forB.map((t) => t.title),
    ["beta housekeeping"]
  );

  // available=true is the cross-workspace hole in its worst form: it returns
  // every unowned pending task.
  const availableToB = await center.listTasks({
    organizationId: ORG_B,
    available: true,
  });
  assert.equal(availableToB.length, 1);
  assert.equal(availableToB[0].organizationId, ORG_B);

  assert.ok(a.agent.id !== b.agent.id);
});

test("B cannot claim A's task, even though it is pending and unowned", async () => {
  await register(ORG_A, "alpha-worker");
  const b = await register(ORG_B, "beta-worker");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "production change",
    instruction: "alpha only",
  });

  const bIdentity = requireTestFixture(
    await center.authenticateAgent(bearer(b.key))
  );
  const attempt = await center.claimTask(bIdentity, task.id);
  assert.equal(attempt.ok, false);
  assert.equal(
    attempt.ok === false ? attempt.error : "",
    "task_not_found",
    "from beta the task does not exist, which discloses nothing"
  );

  const [stillPending] = await center.listTasks({ organizationId: ORG_A });
  assert.equal(stillPending.status, "pending", "the claim changed nothing");

  const a = await register(ORG_A, "alpha-worker-2");
  const aIdentity = requireTestFixture(
    await center.authenticateAgent(bearer(a.key))
  );
  const own = await center.claimTask(aIdentity, task.id);
  assert.equal(own.ok, true, "the owning workspace can still claim it");
});

test("B cannot report on A's task, and cannot see it through the list", async () => {
  const a = await register(ORG_A, "alpha-worker");
  const b = await register(ORG_B, "beta-worker");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "scoped task",
    instruction: "alpha only",
  });
  const aIdentity = requireTestFixture(
    await center.authenticateAgent(bearer(a.key))
  );
  await center.claimTask(aIdentity, task.id);

  const bIdentity = requireTestFixture(
    await center.authenticateAgent(bearer(b.key))
  );
  const crossed = await center.reportTask(bIdentity, {
    taskId: task.id,
    status: "completed",
    evidence: "beta says this is done",
  });
  assert.equal(crossed, null, "no row updated across the boundary");

  const correct = await center.reportTask(aIdentity, {
    taskId: task.id,
    status: "completed",
    evidence: "alpha finished it",
  });
  assert.ok(correct);
  assert.equal(correct.status, "completed");
});

test("decisions, deployments, approvals and the status board are per organisation", async () => {
  const a = await register(ORG_A, "alpha-worker");
  const b = await register(ORG_B, "beta-worker");
  const aIdentity = requireTestFixture(
    await center.authenticateAgent(bearer(a.key))
  );
  const bIdentity = requireTestFixture(
    await center.authenticateAgent(bearer(b.key))
  );

  await center.recordDecision(aIdentity, {
    organizationId: ORG_A,
    title: "alpha decision",
    body: "alpha body",
  });
  await center.recordDecision(null, {
    organizationId: ORG_B,
    title: "beta decision",
    body: "beta body",
  });
  await center.recordDeployment(aIdentity, {
    organizationId: ORG_A,
    environment: "production",
    status: "succeeded",
  });
  const taskA = await center.createTask({
    organizationId: ORG_A,
    title: "needs approval",
    instruction: "alpha only",
  });
  await center.requestApproval(aIdentity, {
    organizationId: ORG_A,
    taskId: taskA.id,
    reason: "alpha wants permission",
  });

  assert.deepEqual(
    (await center.listDecisions(ORG_A)).map((d) => d.title),
    ["alpha decision"]
  );
  assert.deepEqual(
    (await center.listDecisions(ORG_B)).map((d) => d.title),
    ["beta decision"]
  );
  assert.equal((await center.listDeployments(ORG_A)).length, 1);
  assert.equal((await center.listDeployments(ORG_B)).length, 0);
  assert.equal((await center.listAgents(ORG_A)).length, 1);
  assert.equal((await center.listAgents(ORG_B)).length, 1);

  const statusA = await center.commandCenterStatus(ORG_A);
  const statusB = await center.commandCenterStatus(ORG_B);
  assert.equal(statusA.agents.total, 1);
  assert.equal(statusA.pendingApprovals, 1);
  assert.equal(
    statusB.pendingApprovals,
    0,
    "beta does not see alpha's approval request"
  );
  assert.equal(statusB.tasks.pending ?? 0, 0);

  assert.equal(bIdentity.organizationId, ORG_B);
});

test("per-agent permissions persist only in their workspace", async () => {
  const a = await register(ORG_A, "alpha-permission-worker");
  const b = await register(ORG_B, "beta-permission-worker");

  const changed = await center.updateAgentConfig({
    organizationId: ORG_A,
    agentId: a.agent.id,
    patch: {
      updateWithoutApproval: false,
      deleteWithoutApproval: true,
      sendMessagesWithoutApproval: true,
    },
  });
  assert.equal(changed?.updateWithoutApproval, false);
  assert.equal(changed?.deleteWithoutApproval, true);
  assert.equal(changed?.sendMessagesWithoutApproval, true);

  const crossWorkspace = await center.updateAgentConfig({
    organizationId: ORG_B,
    agentId: a.agent.id,
    patch: { updateWithoutApproval: true },
  });
  assert.equal(crossWorkspace, null);

  const alphaResult = await pg.query(
    `select "updateWithoutApproval", "deleteWithoutApproval", "sendMessagesWithoutApproval"
     from "AgentIdentity" where id = $1`,
    [a.agent.id]
  );
  const betaResult = await pg.query(
    `select "updateWithoutApproval", "deleteWithoutApproval", "sendMessagesWithoutApproval"
     from "AgentIdentity" where id = $1`,
    [b.agent.id]
  );
  assert.deepEqual(alphaResult.rows[0], {
    updateWithoutApproval: false,
    deleteWithoutApproval: true,
    sendMessagesWithoutApproval: true,
  });
  assert.deepEqual(betaResult.rows[0], {
    updateWithoutApproval: true,
    deleteWithoutApproval: false,
    sendMessagesWithoutApproval: false,
  });
});

test("a disallowed worker action creates a task approval before any tool runs", async () => {
  const registered = await register(ORG_A, "alpha-gated-worker");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "Create a document",
    instruction: "Create a project document.",
  });
  const outcome = await runTask(
    {
      ...registered.agent,
      allowedTools: ["project_document_create"],
      updateWithoutApproval: false,
    } as never,
    { taskId: task.id, tool: "project_document_create" }
  );

  assert.equal(outcome.ok, false);
  assert.equal(outcome.status, "awaiting_approval");
  assert.equal(outcome.error, "approval_required");

  const retried = await runTask(
    {
      ...registered.agent,
      allowedTools: ["project_document_create"],
      updateWithoutApproval: false,
    } as never,
    { taskId: task.id, tool: "project_document_create" }
  );
  assert.equal(retried.status, "awaiting_approval");

  const taskResult = await pg.query(
    `select status, "approvalRequired" from "AgentTask" where id = $1`,
    [task.id]
  );
  assert.deepEqual(taskResult.rows[0], {
    status: "pending",
    approvalRequired: true,
  });

  const approvals = await pg.query(
    `select "organizationId", "taskId", reason from "AgentApproval" where "taskId" = $1`,
    [task.id]
  );
  const approvalRows = approvals.rows as Array<{
    organizationId: string;
    taskId: string;
    reason: string;
  }>;
  assert.equal(approvalRows.length, 1);
  assert.equal(approvalRows[0].organizationId, ORG_A);
  assert.equal(approvalRows[0].taskId, task.id);
  assert.match(
    approvalRows[0].reason,
    /^Agent action requires approval: update permission for project_document_create \(payload sha256:[a-f0-9]{64}\)\.$/
  );
});

test("approval is not reusable after the worker payload changes", async () => {
  const registered = await register(ORG_A, "alpha-payload-bound-worker");
  const task = await center.createTask({
    organizationId: ORG_A,
    actorUserId: USER_A,
    title: "Use a browser",
    instruction: "Open the requested page.",
    payload: {
      tool: "browser_task_run",
      startUrl: "https://example.com",
      steps: [{ action: "click", selector: "#first" }],
    },
  });
  const agent = {
    ...registered.agent,
    allowedTools: ["browser_task_run"],
    updateWithoutApproval: true,
  } as never;

  const first = await runTask(agent, {
    taskId: task.id,
    tool: "browser_task_run",
  });
  const firstApproval = (
    await pg.query<{ id: string }>(
      'select id from "AgentApproval" where "taskId" = $1',
      [task.id]
    )
  ).rows[0];
  assert.ok(firstApproval);
  await center.decideApproval({
    organizationId: ORG_A,
    approvalId: firstApproval.id,
    decision: "approved",
    decidedBy: USER_A,
    viewerUserId: USER_A,
  });
  const changed = await runTask(agent, {
    taskId: task.id,
    tool: "browser_task_run",
    payload: {
      startUrl: "https://example.com",
      steps: [{ action: "click", selector: "#second" }],
    },
  });

  assert.equal(first.status, "awaiting_approval");
  assert.equal(changed.status, "rejected");
  assert.equal(
    changed.error,
    "stored_task_mismatch",
    "a dispatcher cannot alter an approved stored command"
  );
  // Even a trusted edit of the stored command cannot reuse the previous approval.
  await pg.query('update "AgentTask" set payload = $1 where id = $2', [
    JSON.stringify({
      tool: "browser_task_run",
      startUrl: "https://example.com",
      steps: [{ action: "click", selector: "#second" }],
    }),
    task.id,
  ]);
  const edited = await runTask(agent, {
    taskId: task.id,
    tool: "browser_task_run",
  });
  assert.equal(edited.status, "awaiting_approval");
  const approvals = await pg.query(
    `select reason from "AgentApproval" where "taskId" = $1 order by "createdAt"`,
    [task.id]
  );
  const approvalRows = approvals.rows as Array<{ reason: string }>;
  assert.equal(approvalRows.length, 2);
  assert.notEqual(approvalRows[0].reason, approvalRows[1].reason);
});

test("a row left at the migration default is visible to nobody", async () => {
  const a = await register(ORG_A, "alpha-worker");
  await pg.exec(
    `insert into "AgentTask" ("id","title","instruction") values (gen_random_uuid(),'legacy row','from before the scope')`
  );
  const tasks = await center.listTasks({ organizationId: ORG_A });
  assert.deepEqual(
    tasks.map((t) => t.title),
    [],
    "unclaimed rows are not served to any workspace"
  );
  const status = await center.commandCenterStatus(ORG_A);
  assert.equal(
    status.tasks.pending,
    undefined,
    "and they are not counted either"
  );
  assert.ok(a.key.startsWith("zk_"));
});

test("a gated task cannot be claimed until its own organisation approved it", async () => {
  const a = await register(ORG_A, "alpha-gated");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "delete the old bucket",
    instruction: "remove it",
    approvalRequired: true,
  });

  const blocked = await center.claimTask(a.agent, task.id);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, "approval_required");

  const approval = await center.requestApproval(a.agent, {
    organizationId: ORG_A,
    taskId: task.id,
    reason: "destroying a bucket is irreversible",
  });

  const stillBlocked = await center.claimTask(a.agent, task.id);
  assert.equal(stillBlocked.ok, false);
  assert.equal(
    stillBlocked.error,
    "approval_required",
    "pending is not approved"
  );

  const decided = await center.decideApproval({
    organizationId: ORG_A,
    approvalId: approval.id,
    decision: "approved",
    decidedBy: "owner:11111111",
  });
  assert.equal(decided?.status, "approved");

  const claimed = await center.claimTask(a.agent, task.id);
  assert.equal(claimed.ok, true);
});

test("a rejected approval can never be claimed or completed", async () => {
  const a = await register(ORG_A, "alpha-rejected");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "rotate production credentials",
    instruction: "rotate",
    approvalRequired: true,
  });
  const approval = await center.requestApproval(a.agent, {
    organizationId: ORG_A,
    taskId: task.id,
    reason: "production credentials",
  });
  await center.decideApproval({
    organizationId: ORG_A,
    approvalId: approval.id,
    decision: "rejected",
    reason: "not safe",
    decidedBy: "owner:11111111",
  });

  const refused = await center.claimTask(a.agent, task.id);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "approval_rejected");

  const reported = await center.reportTask(a.agent, {
    taskId: task.id,
    status: "completed",
    evidence: "pretended to finish",
  });
  assert.equal(
    reported,
    null,
    "a forced report cannot complete a rejected action"
  );

  const [row] = await center.listTasks({ organizationId: ORG_A });
  assert.equal(row.status, "pending");
});

test("another tenant cannot decide an approval, and a second decision changes nothing", async () => {
  const a = await register(ORG_A, "alpha-approve");
  await register(ORG_B, "beta-approve");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "drop a table",
    instruction: "drop",
    approvalRequired: true,
  });
  const approval = await center.requestApproval(a.agent, {
    organizationId: ORG_A,
    taskId: task.id,
    reason: "destructive",
  });

  const fromB = await center.decideApproval({
    organizationId: ORG_B,
    approvalId: approval.id,
    decision: "approved",
    decidedBy: "owner:22222222",
  });
  assert.equal(fromB, null);

  const fromA = await center.decideApproval({
    organizationId: ORG_A,
    approvalId: approval.id,
    decision: "approved",
    decidedBy: "owner:11111111",
  });
  assert.equal(fromA?.status, "approved");

  const again = await center.decideApproval({
    organizationId: ORG_A,
    approvalId: approval.id,
    decision: "rejected",
    reason: "not safe",
    decidedBy: "owner:22222222",
  });
  assert.equal(again, null, "a decided approval cannot be flipped");

  assert.deepEqual(await center.listApprovals(ORG_B), []);
  assert.equal((await center.listApprovals(ORG_A)).length, 1);
});

test("cancelling a task is scoped, and a cancelled task cannot be claimed", async () => {
  const a = await register(ORG_A, "alpha-cancel");
  const task = await center.createTask({
    organizationId: ORG_A,
    title: "long job",
    instruction: "run",
  });

  const fromB = await center.cancelTask({
    organizationId: ORG_B,
    taskId: task.id,
    reason: "not mine but trying anyway",
    by: "owner:22222222",
  });
  assert.equal(fromB, null);

  const fromA = await center.cancelTask({
    organizationId: ORG_A,
    taskId: task.id,
    reason: "no longer needed",
    by: "owner:11111111",
  });
  assert.equal(fromA?.status, "cancelled");

  const claim = await center.claimTask(a.agent, task.id);
  assert.equal(claim.ok, false);
  assert.equal(claim.error, "task_already_claimed");
});

test("the recent-activity audit trail is per organisation", async () => {
  await register(ORG_A, "alpha-audit");
  await register(ORG_B, "beta-audit");
  await center.createTask({
    organizationId: ORG_A,
    title: "A only",
    instruction: "x",
  });
  await center.createTask({
    organizationId: ORG_B,
    title: "B only",
    instruction: "y",
  });

  const activityA = JSON.stringify(await center.recentAgentActivity(ORG_A));
  const activityB = JSON.stringify(await center.recentAgentActivity(ORG_B));
  assert.ok(!activityA.includes("B only"));
  assert.ok(!activityB.includes("A only"));
});

test("permission reads use defaults before the additive migration is applied", async () => {
  const registered = await register(ORG_A, "alpha-pre-migration");
  await pg.exec(
    `alter table "AgentIdentity"
     drop column "updateWithoutApproval",
     drop column "deleteWithoutApproval",
     drop column "sendMessagesWithoutApproval"`
  );

  try {
    const agents = await center.listAgents(ORG_A);
    assert.equal(agents[0]?.updateWithoutApproval, true);
    assert.equal(agents[0]?.deleteWithoutApproval, false);
    assert.equal(agents[0]?.sendMessagesWithoutApproval, false);

    const authenticated = await center.authenticateAgent(
      bearer(registered.key)
    );
    assert.equal(authenticated?.updateWithoutApproval, true);
    assert.equal(authenticated?.deleteWithoutApproval, false);
    assert.equal(authenticated?.sendMessagesWithoutApproval, false);

    const scheduled = await center.firstAgentIdentity(ORG_A);
    assert.equal(scheduled?.updateWithoutApproval, true);
    assert.equal(scheduled?.deleteWithoutApproval, false);
    assert.equal(scheduled?.sendMessagesWithoutApproval, false);
  } finally {
    await apply(sqlFile("pending/0070_agent_permissions.sql"));
  }
});
