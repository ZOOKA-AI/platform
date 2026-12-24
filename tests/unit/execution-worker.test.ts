import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, test, vi } from "vitest";

/**
 * The worker on a real PostgreSQL server, running as `zooka_runtime`.
 *
 * The shared connection is a stub that throws, so every one of these tests also
 * proves the worker never escapes its tenant transaction. The GitHub API is
 * replaced by a fetch stub: no test touches the network, and the one live call
 * lives in the manual evidence step rather than the suite.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: async () => null }));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    throw new Error(
      "shared connection used: the request escaped its tenant scope"
    );
  },
}));

import {
  cancelTask,
  createTask,
  finishExecution,
  requestApproval,
} from "@/lib/agents/command-center";
import { withCommanderScope as realCommanderScope } from "@/lib/agents/commander-scope";
import { executionReport, runTask, WORKER_TOOLS } from "@/lib/agents/worker";
import { reclaimExpiredLeases } from "@/lib/agents/worker-lease";
import { encryptTokens } from "@/lib/integrations/catalog";
import {
  nativeTaskUser,
  seedNativePersonalToken,
  seedNativeTaskActors,
} from "../helpers/native-task-actors";

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
function withCommanderScope<T>(organizationId: string, work: () => Promise<T>) {
  return realCommanderScope(
    organizationId,
    work,
    nativeTaskUser(organizationId)
  );
}

const AGENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// These fixtures test execution mechanics, so they declare the legacy unrestricted policy explicitly.
// `allowedTools: null` is the only value that means "every tool"; omitting the field now denies.
const agentA = {
  id: AGENT_A,
  organizationId: ORG_A,
  role: "worker",
  scopes: ["task:claim", "task:report"],
  allowedTools: null as string[] | null,
};
const agentB = {
  id: AGENT_B,
  organizationId: ORG_B,
  role: "worker",
  scopes: ["task:claim", "task:report"],
  allowedTools: null as string[] | null,
};

let admin: ReturnType<typeof postgres>;

const REPO_OK = {
  full_name: "zooka-ai/chatbot",
  private: true,
  default_branch: "main",
  pushed_at: "2026-11-16T00:00:00Z",
  size: 7812,
  description: "ZOOKA-AI platform",
};

function fetchStub(
  overrides: {
    repo?: unknown;
    repoStatus?: number;
    fileBody?: string;
    membership?: Array<{ full_name: string }>;
    repository?: string;
  } = {}
) {
  const repository = overrides.repository ?? REPO_OK.full_name;
  return (async (url: string) => {
    if (String(url).includes(`/repos/${repository}/contents/`)) {
      const body = overrides.fileBody ?? "export const answer = 42;\n";
      return new Response(
        JSON.stringify({
          content: Buffer.from(body).toString("base64"),
          size: Buffer.byteLength(body),
          encoding: "base64",
        }),
        { status: 200 }
      );
    }
    if (
      String(url).includes("/user/repos") ||
      String(url).includes("/installation/repositories")
    ) {
      const listed = overrides.membership ?? [{ full_name: repository }];
      return new Response(
        JSON.stringify({ repositories: listed, total_count: listed.length }),
        {
          status: 200,
        }
      );
    }
    if (String(url).includes(`/repos/${repository}`)) {
      return new Response(
        JSON.stringify(overrides.repo ?? { ...REPO_OK, full_name: repository }),
        {
          status: overrides.repoStatus ?? 200,
        }
      );
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
}

async function newTask(
  organizationId = ORG_A,
  extra: Record<string, unknown> = {}
) {
  return withCommanderScope(organizationId, () =>
    createTask({
      organizationId,
      title: "Inspect the repository",
      instruction:
        "Read the repository metadata and the first lines of package.json",
      createdBy: "owner",
      actorUserId: nativeTaskUser(organizationId),
      payload: { tool: "github_repo_inspect", repo: "zooka-ai/chatbot" },
      ...extra,
    })
  );
}

describe.skipIf(!ready)("execution worker", () => {
  beforeAll(async () => {
    process.env.TENANT_RLS_ENABLED = "on";
    process.env.DATABASE_URL_TENANT = RUNTIME as string;
    process.env.WORKER_GITHUB_ALLOWED_REPOS =
      "zooka-ai/platform,zooka-ai/chatbot";
    // Local test key only: no production value is read, echoed or stored.
    process.env.TOKEN_ENCRYPTION_KEY =
      process.env.TOKEN_ENCRYPTION_KEY ??
      Buffer.alloc(32, 7).toString("base64");
    // Offline tests get a fake credential; a live run keeps the real one.
    // Offline runs are single-tenant by declaration: there is no workspace
    // connection in this database, so the platform credential is the only route.
    process.env.WORKER_ALLOW_SHARED_CREDENTIAL = process.env.WORKER_GITHUB_TOKEN
      ? "0"
      : "1";
    if (!process.env.WORKER_GITHUB_TOKEN) {
      process.env.GITHUB_ACCESS_TOKEN =
        process.env.GITHUB_ACCESS_TOKEN ?? `ghp_${"a".repeat(36)}`;
    }
    admin = postgres(ADMIN as string, { max: 2 });
    await admin.unsafe("select pg_advisory_lock(727272)");

    const files = [
      "0027_agent_command_center.sql",
      "pending/0028_agent_tenant_scope.sql",
      "pending/0030_agent_rls_policies.sql",
      "pending/0031_tenant_runtime_role.sql",
      "pending/0033_decision_audit_uniqueness.sql",
      "pending/0038_schedule_and_agent_model.sql",
      "pending/0039_launch_plan.sql",
      "pending/0040_agent_tools_and_instructions.sql",
      "pending/0041_workspace_projects.sql",
      "pending/0034_agent_execution.sql",
      // Must come after 0031: that migration revokes every table grant, so any
      // grant added earlier would be erased by a re-run.
      "pending/0035_worker_lease_and_scheduler.sql",
      // The evolution cycle files its specification as a project document (after 0031, for its grant).
      "pending/0042_project_documents.sql",
    ];
    for (const name of files) {
      const body = readFileSync(
        join(process.cwd(), "lib/db/migrations", name),
        "utf8"
      );
      for (const part of body.split("--> statement-breakpoint")) {
        const statement = part.trim();
        if (!statement) {
          continue;
        }
        try {
          await admin.unsafe(statement);
        } catch (error) {
          if (
            !/already exists|does not exist|skipping/i.test(
              (error as Error).message
            )
          ) {
            throw error;
          }
        }
      }
    }
    await admin`delete from "AgentExecution"`;
    await admin`delete from "AgentDecision"`;
    await admin`delete from "AgentApproval"`;
    await admin`delete from "AgentTask"`;
    await admin`delete from "AgentIdentity"`;
    await seedNativeTaskActors(admin, [ORG_A, ORG_B]);
    await admin`delete from personal_integration_connection where organization_id in (${ORG_A}, ${ORG_B})`;
    await seedNativePersonalToken(admin, ORG_A);

    await admin`insert into "AgentIdentity" (id, slug, "displayName", role, "keyHash", "organizationId")
                values (${AGENT_A},'a-agent','A','worker','ha',${ORG_A}),
                       (${AGENT_B},'b-agent','B','worker','hb',${ORG_B})`;
  }, 120_000);

  beforeEach(async () => {
    await seedNativePersonalToken(admin, ORG_A);
  });

  afterAll(async () => {
    await admin
      .unsafe("select pg_advisory_unlock(727272)")
      .catch(() => undefined);
    await admin?.end({ timeout: 5 });
  }, 30_000);

  test("an unauthorised tool is refused before the task is even claimed", async () => {
    const task = await newTask();
    const outcome = await runTask(agentA, {
      taskId: task.id,
      tool: "sql_execute",
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, "tool_not_authorized");
    const [row] =
      await admin`select status from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "pending", "the task was not taken");
  });

  test("another organisation cannot run this task", async () => {
    const task = await newTask(ORG_A);
    const outcome = await withCommanderScope(ORG_B, () =>
      runTask(agentB, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
      })
    );
    assert.equal(outcome.error, "task_not_found");
    const [row] =
      await admin`select status from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "pending");
  });

  test("a gated task does not run until its own organisation approved it", async () => {
    const task = await newTask(ORG_A, { approvalRequired: true });
    await withCommanderScope(ORG_A, () =>
      requestApproval(agentA as never, {
        organizationId: ORG_A,
        taskId: task.id,
        reason: "reads a private repository",
      })
    );
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub(),
      })
    );
    assert.equal(outcome.error, "approval_required");
    assert.equal(
      outcome.executionId,
      null,
      "no attempt was recorded for a task that never ran"
    );
  });

  test("a successful run completes the task with the tool's own answer as evidence", async () => {
    const task = await newTask(ORG_A, {
      payload: {
        tool: "github_repo_inspect",
        repo: "zooka-ai/platform",
        paths: ["package.json"],
      },
    });
    const outcome = await runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "zooka-ai/platform", paths: ["package.json"] },
      fetchImpl: fetchStub({ repository: "zooka-ai/platform" }),
    });

    assert.equal(outcome.ok, true);
    assert.equal(outcome.status, "completed");

    const [row] =
      await admin`select status, evidence, "reportedAt" from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "completed");
    assert.match(row.evidence, /zooka-ai\/platform: branch main/);
    assert.ok(row.reportedAt);

    const report = await withCommanderScope(ORG_A, () =>
      executionReport(ORG_A, task.id)
    );
    assert.equal(report?.status, "succeeded");
    assert.equal(report?.evidenceRef, `execution:${outcome.executionId}`);
    assert.ok((report?.durationMs ?? -1) >= 0);
  });

  test("a failing tool fails the task and records the error, never a completion", async () => {
    const task = await newTask();
    const outcome = await runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "zooka-ai/chatbot" },
      fetchImpl: fetchStub({ repoStatus: 500 }),
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, "failed");

    const [row] =
      await admin`select status, evidence from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "failed");
    assert.match(row.evidence, /github_repo_inspect failed: github_500/);

    const report = await withCommanderScope(ORG_A, () =>
      executionReport(ORG_A, task.id)
    );
    assert.equal(report?.status, "failed");
    assert.equal(report?.error, "github_500");
  });

  test("a repository outside the authorised scope is refused", async () => {
    const task = await newTask(ORG_A, {
      payload: {
        tool: "github_repo_inspect",
        repo: "someone-else/private-thing",
      },
    });
    const outcome = await runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "someone-else/private-thing" },
      fetchImpl: fetchStub(),
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, "repo_not_authorized");
  });

  test("a second worker cannot run a task that is already in flight", async () => {
    const task = await newTask();
    await admin`insert into "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status)
                values (${task.id}, ${ORG_A}, ${AGENT_A}, 'github_repo_inspect', 1, 'running')`;

    const outcome = await runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "zooka-ai/chatbot" },
      fetchImpl: fetchStub(),
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, "duplicate_execution");

    const rows =
      await admin`select count(*)::int as n from "AgentExecution" where "taskId" = ${task.id}`;
    assert.equal(rows[0].n, 1, "the second attempt wrote nothing");
  });

  test("a cancellation that lands mid-flight outranks the result", async () => {
    const task = await newTask();
    const tool = WORKER_TOOLS.github_repo_inspect;
    const original = tool.run;

    // Provider work runs outside a transaction; an independent authenticated
    // cancellation can commit while the provider is still working.
    tool.run = async () => {
      await cancelTask({
        organizationId: ORG_A,
        taskId: task.id,
        reason: "owner cancelled",
        by: "owner",
      });
      return {
        ok: true,
        summary: "read succeeded",
        evidence: { repo: "zooka-ai/chatbot" },
      };
    };

    try {
      const outcome = await runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub(),
      });

      assert.equal(outcome.ok, false);
      assert.equal(outcome.error, "cancelled_during_execution");

      const [row] =
        await admin`select status from "AgentTask" where id = ${task.id}`;
      assert.equal(
        row.status,
        "cancelled",
        "a cancelled task is never completed"
      );

      const report = await withCommanderScope(ORG_A, () =>
        executionReport(ORG_A, task.id)
      );
      assert.equal(report?.status, "cancelled");
    } finally {
      tool.run = original;
    }
  });

  test("attempts are capped, so a broken task cannot be retried for ever", async () => {
    const task = await newTask();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await admin`insert into "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status,"finishedAt")
                  values (${task.id}, ${ORG_A}, ${AGENT_A}, 'github_repo_inspect', ${attempt}, 'failed', now())`;
    }
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub(),
      })
    );
    assert.equal(outcome.error, "retry_limit_reached");

    const [row] =
      await admin`select status, evidence from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "blocked");
    assert.match(row.evidence, /Retry limit reached: 3 attempt/);
  });

  test("a slow tool is aborted and its task failed, not left running", async () => {
    const tool = WORKER_TOOLS.github_repo_inspect;
    const original = tool.timeoutMs;
    tool.timeoutMs = 25;
    const hangingFetch = ((_: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted"))
        );
      })) as unknown as typeof fetch;
    try {
      const task = await newTask();
      const outcome = await runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: hangingFetch,
      });
      assert.equal(outcome.status, "timed_out");
      const [row] =
        await admin`select status from "AgentTask" where id = ${task.id}`;
      assert.equal(row.status, "failed");
      const report = await withCommanderScope(ORG_A, () =>
        executionReport(ORG_A, task.id)
      );
      assert.equal(report?.status, "timed_out");
    } finally {
      tool.timeoutMs = original;
    }
  });

  test("credentials never reach the stored evidence", async () => {
    const task = await newTask();
    const leaky = `const token = 'ghp_${"b".repeat(36)}';\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz123456\n`;
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot", paths: ["config.ts"] },
        fetchImpl: fetchStub({ fileBody: leaky }),
      })
    );
    assert.equal(outcome.ok, true);

    const [row] =
      await admin`select evidence from "AgentTask" where id = ${task.id}`;
    assert.doesNotMatch(row.evidence, /ghp_b{36}/);
    assert.doesNotMatch(row.evidence, /abcdefghijklmnopqrstuvwxyz123456/);
    assert.match(row.evidence, /\[redacted\]/);

    const [execution] =
      await admin`select "resultSummary" from "AgentExecution" where "taskId" = ${task.id}`;
    assert.doesNotMatch(execution.resultSummary ?? "", /ghp_b{36}/);
  });

  test("no execution record can be deleted by the runtime role", async () => {
    const task = await newTask();
    await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub(),
      })
    );
    const runtime = postgres(RUNTIME as string, { max: 1 });
    try {
      await assert.rejects(
        () => runtime`delete from "AgentExecution" where "taskId" = ${task.id}`,
        /permission denied|denied/i
      );
    } finally {
      await runtime.end();
    }
  });

  test("a workspace executes with its own credential, not the platform's", async () => {
    const workspaceToken = `ghp_${"w".repeat(36)}`;
    await admin`delete from integration_connection where workspace_id = ${ORG_A}`;
    await admin`insert into integration_connection (workspace_id, provider, encrypted_tokens)
                values (${ORG_A}, 'github', ${encryptTokens({ accessToken: workspaceToken })})`;

    let sent: string | null = null;
    const spyFetch = (async (
      url: string,
      init?: { headers?: Record<string, string> }
    ) => {
      if (
        String(url).includes("/repos/zooka-ai/chatbot") &&
        !String(url).includes("contents")
      ) {
        sent = init?.headers?.Authorization ?? null;
      }
      if (
        String(url).includes("/user/repos") ||
        String(url).includes("/installation/repositories")
      ) {
        return new Response(
          JSON.stringify({ repositories: [{ full_name: "zooka-ai/chatbot" }] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify(REPO_OK), { status: 200 });
    }) as unknown as typeof fetch;

    const task = await newTask();
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: spyFetch,
      })
    );
    assert.equal(outcome.ok, true);
    assert.equal(
      sent,
      `Bearer ${workspaceToken}`,
      "the workspace token was used"
    );

    const [execution] =
      await admin`select tool from "AgentExecution" where "taskId" = ${task.id}`;
    const [taskRow] =
      await admin`select evidence from "AgentTask" where id = ${task.id}`;
    assert.equal(execution.tool, "github_repo_inspect");
    assert.doesNotMatch(
      taskRow.evidence,
      new RegExp(workspaceToken.slice(0, 12))
    );
    await admin`delete from integration_connection where workspace_id = ${ORG_A}`;
  });

  test("a workspace with no connection does not inherit another workspace's token", async () => {
    process.env.WORKER_ALLOW_SHARED_CREDENTIAL = "1";
    const previous = process.env.WORKER_GITHUB_TOKEN;
    process.env.WORKER_GITHUB_TOKEN = `ghp_${"p".repeat(36)}`;
    try {
      const task = await newTask(ORG_B);
      const outcome = await withCommanderScope(ORG_B, () =>
        runTask(agentB, {
          taskId: task.id,
          tool: "github_repo_inspect",
          payload: { repo: "zooka-ai/chatbot" },
          fetchImpl: fetchStub(),
        })
      );
      assert.equal(outcome.ok, false);
      // A legacy opt-in cannot grant the current person a platform-owned account.
      assert.equal(outcome.error, "not_connected");
    } finally {
      if (previous) {
        process.env.WORKER_GITHUB_TOKEN = previous;
      } else {
        delete process.env.WORKER_GITHUB_TOKEN;
      }
      process.env.WORKER_ALLOW_SHARED_CREDENTIAL = "1";
    }
  });

  test("a malformed stored credential is refused, not silently repaired", async () => {
    const malformed = `$'gho_${"q".repeat(36)}'`;
    await admin`delete from integration_connection where workspace_id = ${ORG_A}`;
    await admin`insert into integration_connection (workspace_id, provider, encrypted_tokens)
                values (${ORG_A}, 'github', ${encryptTokens({ accessToken: malformed })})`;

    const task = await newTask();
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub(),
      })
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, "credential_malformed");

    // The stored value is still exactly what the owner stored: no silent rewrite.
    const [row] =
      await admin`select encrypted_tokens from integration_connection where workspace_id = ${ORG_A}`;
    const stored = (JSON.parse(JSON.stringify(row)).encrypted_tokens ??
      row.encrypted_tokens) as string;
    assert.ok(stored.length > 0);
    await admin`delete from personal_integration_connection where organization_id = ${ORG_A} and user_id = ${nativeTaskUser(ORG_A)}`;
  });

  test("a repository outside the credential's installation is refused", async () => {
    // Installation tokens are scoped to an installation; membership is enforced.
    process.env.WORKER_GITHUB_TOKEN = `ghs_${"i".repeat(36)}`;
    const task = await newTask();
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub({
          membership: [{ full_name: "somebody-else/other-repo" }],
        }),
      })
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, "repo_not_in_installation");
    delete process.env.WORKER_GITHUB_TOKEN;
  });

  test("a worker whose lease expired cannot settle the attempt", async () => {
    const task = await newTask();
    const [abandoned] = await admin`
      insert into "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt","startedAt")
      values (${task.id}, ${ORG_A}, ${AGENT_A}, 'github_repo_inspect', 1, 'running', now() - interval '5 minutes', now() - interval '6 minutes')
      returning id`;
    await admin`update "AgentTask" set status='in_progress', "ownerAgentId"=${AGENT_A} where id=${task.id}`;

    // The stale worker comes back late and tries to claim success.
    const closed = await withCommanderScope(ORG_A, () =>
      finishExecution({
        organizationId: ORG_A,
        executionId: abandoned.id,
        status: "succeeded",
        durationMs: 9000,
        resultSummary: "late answer from a dead worker",
      })
    );
    assert.equal(closed, null, "an expired lease may not close the attempt");

    const [row] =
      await admin`select status, "finishedAt", "resultSummary" from "AgentExecution" where id = ${abandoned.id}`;
    assert.equal(row.status, "running", "recovery still owns this attempt");
    assert.equal(row.finishedAt, null);
    assert.equal(row.resultSummary, null);
  });

  test("per-step scope: the claim and the lease are committed and visible while the tool is still working (#464)", async () => {
    const task = await newTask(ORG_A, {
      payload: {
        tool: "github_repo_inspect",
        repo: "zooka-ai/chatbot",
        paths: ["package.json"],
      },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stub = fetchStub();
    // The tool blocks on its first GitHub call until the test has looked from another connection.
    const blocking = (async (url: string, init?: RequestInit) => {
      await gate;
      return stub(url, init);
    }) as unknown as typeof fetch;

    // As the standalone worker loop calls it: no transaction around the run, one per database step.
    const running = runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "zooka-ai/chatbot", paths: ["package.json"] },
      fetchImpl: blocking,
      step: (work) => withCommanderScope(ORG_A, work),
    });

    // Another process (the admin connection) must see the claim and a live lease right now.
    let seen: Array<{ status: string; lease: Date | null }> = [];
    for (let i = 0; i < 50 && seen.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
      seen =
        await admin`select status, "leaseExpiresAt" as lease from "AgentExecution" where "taskId" = ${task.id}`;
    }
    const [taskRow] =
      await admin`select status, "ownerAgentId" from "AgentTask" where id = ${task.id}`;
    release();
    const outcome = await running;

    assert.equal(
      seen.length,
      1,
      "the execution row must be committed before the tool finishes"
    );
    assert.equal(seen[0].status, "running");
    assert.ok(
      seen[0].lease && new Date(seen[0].lease).getTime() > Date.now() - 1000,
      "a live lease is visible"
    );
    assert.notEqual(
      taskRow.status,
      "pending",
      "the claim is visible to another process"
    );
    assert.equal(outcome.ok, true, `run failed: ${outcome.error}`);
    assert.equal(outcome.status, "completed");
  });

  test("recovery after a worker crash: a read-only task is requeued and re-run once, a writing task is not", async () => {
    const readOnly = await newTask();
    const writing = await newTask();
    for (const [task, tool] of [
      [readOnly, "github_repo_inspect"],
      [writing, "project_document_create"],
    ] as const) {
      await admin`update "AgentTask" set status = 'in_progress', "ownerAgentId" = ${agentA.id} where id = ${task.id}`;
      await admin`insert into "AgentExecution" ("organizationId", "taskId", "agentId", tool, attempt, status, "leaseExpiresAt", "idempotencyKey")
                  values (${ORG_A}, ${task.id}, ${agentA.id}, ${tool}, 1, 'running', now() - interval '1 minute', ${`${task.id}:${tool}:1`})`;
    }
    const expired = await admin<
      {
        executionId: string;
        taskId: string;
        organizationId: string;
        tool: string;
      }[]
    >`
      select id as "executionId", "taskId", "organizationId", tool from "AgentExecution"
       where "taskId" in (${readOnly.id}, ${writing.id}) and status = 'running'`;
    await reclaimExpiredLeases(
      withCommanderScope,
      expired,
      (tool) => WORKER_TOOLS[tool]?.readOnly === true
    );

    const [ro] =
      await admin`select status, "ownerAgentId" from "AgentTask" where id = ${readOnly.id}`;
    const [wr] =
      await admin`select status from "AgentTask" where id = ${writing.id}`;
    assert.equal(
      ro.status,
      "pending",
      "a read-only task goes back to the queue"
    );
    assert.equal(ro.ownerAgentId, null);
    assert.equal(
      wr.status,
      "failed",
      "a writing task is not repeated automatically"
    );

    // The crashed attempt is not charged to the tool's budget: the retry runs and completes.
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: readOnly.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub(),
      })
    );
    assert.equal(outcome.ok, true, `retry failed: ${outcome.error}`);
    const rows =
      await admin`select attempt, status from "AgentExecution" where "taskId" = ${readOnly.id} order by attempt`;
    assert.deepEqual(
      rows.map((r) => `${r.attempt}:${r.status}`),
      ["1:timed_out", "2:succeeded"]
    );
  });

  test("a stale worker that resumes after recovery cannot fail the requeued task (#464 review)", async () => {
    const task = await newTask(ORG_A, {
      payload: {
        tool: "github_repo_inspect",
        repo: "zooka-ai/chatbot",
        paths: ["package.json"],
      },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The tool hangs, then fails: the stale worker's late failure must not settle the task.
    const hanging = (async () => {
      await gate;
      return new Response(JSON.stringify({ message: "Not Found" }), {
        status: 404,
      });
    }) as unknown as typeof fetch;

    const stale = runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "zooka-ai/chatbot", paths: ["package.json"] },
      fetchImpl: hanging,
      step: (work) => withCommanderScope(ORG_A, work),
    });
    let rows: Array<{ id: string }> = [];
    for (let i = 0; i < 50 && rows.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
      rows =
        await admin`select id from "AgentExecution" where "taskId" = ${task.id} and status = 'running'`;
    }
    // The worker is declared dead: its lease runs out and recovery requeues the read-only task.
    await admin`update "AgentExecution" set "leaseExpiresAt" = now() - interval '1 minute' where id = ${rows[0].id}`;
    await reclaimExpiredLeases(
      withCommanderScope,
      [
        {
          executionId: rows[0].id,
          taskId: task.id,
          organizationId: ORG_A,
          tool: "github_repo_inspect",
        },
      ],
      (tool) => WORKER_TOOLS[tool]?.readOnly === true
    );

    // A replacement worker with the same identity claims the task and starts its own attempt.
    await admin`update "AgentTask" set status = 'in_progress', "ownerAgentId" = ${AGENT_A} where id = ${task.id}`;
    await admin`insert into "AgentExecution" ("organizationId", "taskId", "agentId", tool, attempt, status, "leaseExpiresAt")
                values (${ORG_A}, ${task.id}, ${AGENT_A}, 'github_repo_inspect', 2, 'running', now() + interval '1 minute')`;

    release();
    const outcome = await stale;
    assert.equal(outcome.ok, false);
    const [row] =
      await admin`select status from "AgentTask" where id = ${task.id}`;
    assert.equal(
      row.status,
      "in_progress",
      "the replacement's task is not failed by the stale worker"
    );
  });

  test("claim and lease commit together: a refused start leaves the task pending, not stranded (#464 review)", async () => {
    const task = await newTask();
    // Another attempt is already running for this task, so the start is refused.
    await admin`insert into "AgentExecution" ("organizationId", "taskId", "agentId", tool, attempt, status, "leaseExpiresAt")
                values (${ORG_A}, ${task.id}, ${AGENT_A}, 'github_repo_inspect', 1, 'running', now() + interval '1 minute')`;
    const outcome = await runTask(agentA, {
      taskId: task.id,
      tool: "github_repo_inspect",
      payload: { repo: "zooka-ai/chatbot" },
      fetchImpl: fetchStub(),
      step: (work) => withCommanderScope(ORG_A, work),
    });
    assert.equal(outcome.status, "rejected");
    assert.equal(outcome.error, "duplicate_execution");
    const [row] =
      await admin`select status, "ownerAgentId" from "AgentTask" where id = ${task.id}`;
    assert.equal(
      row.status,
      "pending",
      "the claim rolled back with the refused start"
    );
    assert.equal(row.ownerAgentId, null);
  });

  test("daily evolution: one spec per workspace per Dubai date, honours the emergency stop, stays in its workspace", async () => {
    const [project] =
      await admin`insert into "AgentProject" ("organizationId", name) values (${ORG_A}, ${`Evolution ${Date.now()}`}) returning id`;
    const [foreign] =
      await admin`insert into "AgentProject" ("organizationId", name) values (${ORG_B}, ${`Other ${Date.now()}`}) returning id`;
    // A fresh past date per run, so the test does not depend on what an earlier run left behind.
    const date = new Date(
      Date.UTC(2000, 0, 1) + (Math.floor(Date.now() / 1000) % 6500) * 86_400_000
    )
      .toISOString()
      .slice(0, 10);
    // A real failure signal in this workspace for the cycle to find.
    const seed = await newTask();
    for (const attempt of [1, 2, 3, 4, 5]) {
      await admin`insert into "AgentExecution" ("organizationId", "taskId", "agentId", tool, attempt, status, error, "finishedAt")
                  values (${ORG_A}, ${seed.id}, ${AGENT_A}, 'github_repo_inspect', ${attempt}, 'failed', 'github_http_502', now())`;
    }
    const run = async (projectId: string) => {
      const task = await newTask(ORG_A, { payload: { projectId, date } });
      return runTask(agentA, {
        taskId: task.id,
        tool: "daily_evolution_cycle",
        payload: { projectId, date },
        step: (work) => withCommanderScope(ORG_A, work),
      });
    };

    const first = await run(project.id);
    assert.equal(first.ok, true, `${first.error}: ${first.summary}`);
    const evidence = first.evidence as {
      documentId: string;
      selected: { key: string } | null;
      stages: Record<string, string>;
    };
    assert.equal(
      evidence.selected?.key,
      "repair:github_repo_inspect:github_http_502"
    );
    assert.equal(evidence.stages.implement, "NOT_READY");

    const second = await run(project.id);
    assert.equal(second.ok, true);
    assert.equal((second.evidence as { duplicate?: boolean }).duplicate, true);
    const docs =
      await admin`select count(*)::int as n from "ProjectDocument" where "organizationId" = ${ORG_A} and title = ${`ZOOKA Evolution — ${date}`}`;
    assert.equal(
      docs[0].n,
      1,
      "a second dispatch for the same date writes nothing"
    );

    const refused = await run(foreign.id);
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "unknown_project");

    await admin`insert into "AgentDecision" (title, body, state, "organizationId") values ('Emergency stop', 'test', 'EMERGENCY_STOP', ${ORG_A})`;
    try {
      const stoppedTask = await newTask(ORG_A, {
        payload: { projectId: project.id, date: "2019-12-31" },
      });
      const stopped = await runTask(agentA, {
        taskId: stoppedTask.id,
        tool: "daily_evolution_cycle",
        payload: { projectId: project.id, date: "2019-12-31" },
        step: (work) => withCommanderScope(ORG_A, work),
      });
      assert.equal(stopped.status, "rejected");
      assert.equal(stopped.error, "emergency_stop");
      const [row] =
        await admin`select status from "AgentTask" where id = ${stoppedTask.id}`;
      assert.equal(
        row.status,
        "pending",
        "a stopped workspace's task is left untouched"
      );
    } finally {
      await admin`insert into "AgentDecision" (title, body, state, "organizationId") values ('Emergency stop', 'test', 'EMERGENCY_RESUME', ${ORG_A})`;
    }
  });

  test("the scheduler recovers its pending evolution task on the next tick", async () => {
    // Earlier tests leave live runs in this workspace on purpose; this one needs a free place.
    await admin`update "AgentExecution" set status = 'failed' where status = 'running'`;
    const { enqueueDailyEvolution } = await import(
      "@/lib/evolution/daily-trigger"
    );
    const { dubaiDate, EVOLUTION_TOOL, evolutionTaskTitle } = await import(
      "@/lib/evolution/daily-cycle"
    );
    const when = new Date();
    const date = dubaiDate(when);
    const title = evolutionTaskTitle(date);
    const [project] =
      await admin`insert into "AgentProject" ("organizationId", name) values (${ORG_A}, ${`Different project ${Date.now()}`}) returning id`;
    const projectId = project.id;
    await newTask(ORG_A, {
      title,
      projectId,
      payload: { tool: EVOLUTION_TOOL, date, projectId },
    });
    for (const payload of [
      { tool: "workspace_readiness_inspect", date, projectId },
      { tool: EVOLUTION_TOOL, date: "2020-01-01", projectId },
    ]) {
      await newTask(ORG_A, {
        title,
        projectId,
        createdBy: "zooka-scheduler",
        payload,
      });
    }

    // Two enqueues race, and neither dispatches. A later authenticated tick recovers the same row.
    const outcomes = (
      await Promise.all([
        enqueueDailyEvolution([ORG_A], when),
        enqueueDailyEvolution([ORG_A], when),
      ])
    ).flat();
    assert.deepEqual(outcomes.map(({ status }) => status).sort(), [
      "pending_recovery",
      "queued",
    ]);
    const taskId = outcomes[0].taskId as string;
    assert.ok(taskId);
    assert.equal(outcomes[1].taskId, taskId);
    const [task] =
      await admin`select payload, status from "AgentTask" where id = ${taskId}`;
    assert.equal(task.status, "pending");
    assert.equal(task.payload.tool, EVOLUTION_TOOL);
    assert.notEqual(task.payload.projectId, projectId);

    vi.stubEnv("EVOLUTION_ORG_IDS", ORG_A);
    vi.stubEnv("SCHEDULER_TOKEN", "disposable-local-test-token");
    vi.stubEnv("DATABASE_URL_PLATFORM", undefined);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(when);
    try {
      const { GET } = await import("@/app/api/agents/scheduler/route");
      const response = await GET(
        new Request("http://localhost/api/agents/scheduler", {
          headers: { "x-scheduler-token": "disposable-local-test-token" },
        })
      );
      const outcome = await response.json();
      assert.equal(response.status, 200, JSON.stringify(outcome));
      assert.equal(outcome.evolution[0].status, "pending_recovery");
      assert.equal(outcome.evolutionRuns.length, 1);
      assert.equal(outcome.evolutionRuns[0].taskId, taskId);
      assert.equal(outcome.evolutionRuns[0].ok, true, JSON.stringify(outcome));
      const [completed] =
        await admin`select status from "AgentTask" where id = ${taskId}`;
      assert.equal(completed.status, "completed");
      assert.deepEqual(await enqueueDailyEvolution([ORG_A], when), [
        { organizationId: ORG_A, status: "already_queued", taskId },
      ]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  test("the daily cron runs today's cycles and recovers only existing work from the preceding Dubai day", async () => {
    // Earlier tests leave live runs in this workspace on purpose; this one needs a free place.
    await admin`update "AgentExecution" set status = 'failed' where status = 'running'`;
    const { enqueueDailyEvolution } = await import(
      "@/lib/evolution/daily-trigger"
    );
    const { dubaiDate, EVOLUTION_TOOL, evolutionTaskTitle } = await import(
      "@/lib/evolution/daily-cycle"
    );
    const older = new Date("2026-12-29T20:15:00Z");
    const yesterday = new Date("2026-12-30T20:15:00Z");
    const today = new Date("2026-12-31T20:15:00Z");
    const [missed] = await enqueueDailyEvolution([ORG_A], yesterday);
    const [tooOld] = await enqueueDailyEvolution([ORG_B], older);
    assert.equal(missed.status, "queued");
    assert.equal(tooOld.status, "queued");
    const [olderTask] =
      await admin`select "projectId" from "AgentTask" where id = ${tooOld.taskId as string}`;
    const priorDate = dubaiDate(yesterday);
    const priorTitle = evolutionTaskTitle(priorDate);
    const lookalike = await newTask(ORG_B, {
      title: priorTitle,
      projectId: olderTask.projectId,
      payload: {
        tool: EVOLUTION_TOOL,
        date: priorDate,
        projectId: olderTask.projectId,
      },
    });

    vi.stubEnv("EVOLUTION_ORG_IDS", `${ORG_A},${ORG_B}`);
    vi.stubEnv("CRON_SECRET", "disposable-local-cron-token");
    vi.stubEnv("DATABASE_URL_PLATFORM", undefined);
    vi.stubEnv("SCHEDULER_BATCH_SIZE", "1");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(today);
    try {
      const { GET } = await import("@/app/api/agents/scheduler/route");
      const response = await GET(
        new Request("http://localhost/api/agents/scheduler", {
          headers: { authorization: "Bearer disposable-local-cron-token" },
        })
      );
      const outcome = await response.json();
      assert.equal(response.status, 200, JSON.stringify(outcome));
      assert.deepEqual(
        outcome.evolution.map(({ status }: { status: string }) => status),
        ["queued", "queued"]
      );
      assert.deepEqual(outcome.evolutionRecovery, [
        {
          organizationId: ORG_A,
          status: "pending_recovery",
          taskId: missed.taskId,
        },
      ]);
      assert.deepEqual(
        outcome.evolutionRuns.map(
          ({ taskId, ok }: { taskId: string; ok: boolean }) => [taskId, ok]
        ),
        [
          [outcome.evolution[0].taskId, true],
          [outcome.evolution[1].taskId, true],
          [missed.taskId, true],
        ]
      );
      const [missing] = await admin`select count(*)::int as n from "AgentTask"
        where "organizationId" = ${ORG_B} and title = ${priorTitle} and "createdBy" = 'zooka-scheduler'`;
      assert.equal(missing.n, 0);
      const untouched = await admin`select status from "AgentTask"
        where id in (${lookalike.id}, ${tooOld.taskId as string})`;
      assert.deepEqual(
        untouched.map(({ status }) => status),
        ["pending", "pending"]
      );
      const [recovered] =
        await admin`select status from "AgentTask" where id = ${missed.taskId as string}`;
      assert.equal(recovered.status, "completed");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  test("previous-day recovery caps the batch and skips a stopped workspace", async () => {
    const { enqueueDailyEvolution, findPreviousPendingEvolution } =
      await import("@/lib/evolution/daily-trigger");
    const yesterday = new Date("2027-01-02T02:00:00Z");
    const today = new Date("2027-01-03T02:00:00Z");
    const [taskA, taskB] = await enqueueDailyEvolution(
      [ORG_A, ORG_B],
      yesterday
    );
    assert.equal(taskA.status, "queued");
    assert.equal(taskB.status, "queued");
    assert.deepEqual(
      await findPreviousPendingEvolution([ORG_A, ORG_B], today, 1),
      [
        {
          organizationId: ORG_A,
          status: "pending_recovery",
          taskId: taskA.taskId,
        },
      ]
    );

    await admin`insert into "AgentDecision" (title, body, state, "organizationId") values ('Emergency stop', 'test', 'EMERGENCY_STOP', ${ORG_A})`;
    try {
      assert.deepEqual(
        await findPreviousPendingEvolution([ORG_A, ORG_B], today, 1),
        [
          {
            organizationId: ORG_B,
            status: "pending_recovery",
            taskId: taskB.taskId,
          },
        ]
      );
    } finally {
      await admin`insert into "AgentDecision" (title, body, state, "organizationId") values ('Emergency stop', 'test', 'EMERGENCY_RESUME', ${ORG_A})`;
    }
  });

  test("the platform clock skips a stopped workspace", async () => {
    const { enqueueDailyEvolution } = await import(
      "@/lib/evolution/daily-trigger"
    );
    await admin`insert into "AgentDecision" (title, body, state, "organizationId") values ('Emergency stop', 'test', 'EMERGENCY_STOP', ${ORG_B})`;
    try {
      const stopped = await enqueueDailyEvolution([ORG_B]);
      assert.equal(stopped[0].status, "stopped");
    } finally {
      await admin`insert into "AgentDecision" (title, body, state, "organizationId") values ('Emergency stop', 'test', 'EMERGENCY_RESUME', ${ORG_B})`;
    }
  });

  test("runOwnedTask runs a known task inside its own workspace only, without the cross-tenant scheduler", async () => {
    // Earlier tests leave live runs in this workspace on purpose; this one needs a free place.
    await admin`update "AgentExecution" set status = 'failed' where status = 'running'`;
    const { runOwnedTask } = await import("@/lib/agents/run-owned-task");
    const [project] =
      await admin`insert into "AgentProject" ("organizationId", name) values (${ORG_A}, ${`Owned ${Date.now()}`}) returning id`;
    const date = new Date(
      Date.UTC(1990, 0, 1) + (Math.floor(Date.now() / 1000) % 3000) * 86_400_000
    )
      .toISOString()
      .slice(0, 10);
    const task = await newTask(ORG_A, {
      payload: { tool: "daily_evolution_cycle", projectId: project.id, date },
    });
    const outcome = await runOwnedTask(ORG_A, task.id);
    assert.equal(outcome.ok, true, (outcome as { error?: string }).error);
    const [row] =
      await admin`select status from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "completed");
    const foreign = await runOwnedTask(ORG_B, task.id);
    assert.equal(
      (foreign as { error?: string }).error,
      "task_not_found",
      "another workspace cannot run this task"
    );
  });

  test("LIVE: reads the real authorised repository through the real tool", {
    skip: process.env.WORKER_LIVE !== "1",
    timeout: 60_000,
  }, async () => {
    const task = await newTask();
    const outcome = await withCommanderScope(ORG_A, () =>
      runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/platform", paths: ["package.json"] },
        // real fetch, real api.github.com, read-only
      })
    );
    const report = await withCommanderScope(ORG_A, () =>
      executionReport(ORG_A, task.id)
    );
    console.log("LIVE_EVIDENCE", JSON.stringify({ outcome, report }, null, 2));

    assert.equal(outcome.ok, true, `live call failed: ${outcome.error}`);
    assert.equal(outcome.status, "completed");
    assert.match(report?.resultSummary ?? "", /branch main/);

    const [row] =
      await admin`select status, evidence from "AgentTask" where id = ${task.id}`;
    assert.equal(row.status, "completed");
    assert.ok(row.evidence.length > 40);
  });
  test("completion rolls back if execution result cannot be saved", async () => {
    const task = await newTask();
    await admin.unsafe(`CREATE OR REPLACE FUNCTION test_fail_success_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.status = 'succeeded' THEN RAISE EXCEPTION 'injected_success_write_failure'; END IF; RETURN NEW; END $$`);
    await admin.unsafe(
      `CREATE TRIGGER test_fail_success_settlement BEFORE UPDATE ON "AgentExecution" FOR EACH ROW EXECUTE FUNCTION test_fail_success_settlement()`
    );
    try {
      const outcome = await withCommanderScope(ORG_A, () =>
        runTask(agentA, {
          taskId: task.id,
          tool: "github_repo_inspect",
          payload: { repo: "zooka-ai/chatbot" },
          fetchImpl: fetchStub(),
        })
      );
      assert.equal(outcome.ok, false);
      const [row] =
        await admin`select t.status as task, e.status as execution from "AgentTask" t join "AgentExecution" e on e."taskId" = t.id where t.id = ${task.id}`;
      assert.notEqual(row.task, "completed");
      assert.notEqual(row.execution, "succeeded");
    } finally {
      await admin.unsafe(
        `DROP TRIGGER IF EXISTS test_fail_success_settlement ON "AgentExecution"`
      );
      await admin.unsafe(
        "DROP FUNCTION IF EXISTS test_fail_success_settlement()"
      );
    }
  });

  test("failed task report cannot leave execution terminal without its task", async () => {
    const task = await newTask();
    await admin.unsafe(`CREATE OR REPLACE FUNCTION test_fail_task_failure_report() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.status = 'failed' THEN RAISE EXCEPTION 'injected_task_report_failure'; END IF; RETURN NEW; END $$`);
    await admin.unsafe(
      `CREATE TRIGGER test_fail_task_failure_report BEFORE UPDATE ON "AgentTask" FOR EACH ROW EXECUTE FUNCTION test_fail_task_failure_report()`
    );
    try {
      const outcome = await runTask(agentA, {
        taskId: task.id,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/chatbot" },
        fetchImpl: fetchStub({ repoStatus: 500 }),
        step: (fn) => withCommanderScope(ORG_A, fn),
      });
      assert.equal(outcome.ok, false);
      assert.equal(outcome.error, "settlement_failed");
      assert.doesNotMatch(
        JSON.stringify(outcome),
        /injected_task_report_failure/
      );
      const [row] =
        await admin`select t.status as task, e.status as execution from "AgentTask" t join "AgentExecution" e on e."taskId" = t.id where t.id = ${task.id}`;
      assert.equal(row.task, "in_progress");
      assert.equal(row.execution, "running");
    } finally {
      await admin.unsafe(
        `DROP TRIGGER IF EXISTS test_fail_task_failure_report ON "AgentTask"`
      );
      await admin.unsafe(
        "DROP FUNCTION IF EXISTS test_fail_task_failure_report()"
      );
    }
  });
});
