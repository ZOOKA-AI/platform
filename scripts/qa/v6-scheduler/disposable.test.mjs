import { rejects, strictEqual, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { verifyRunWindow } from "./cycles.mjs";
import { requireHostedJob, verifyCluster } from "./disposable.mjs";

const ref = "refs/heads/codex/zooka-v6-ci-only-20261225";
const database = "scheduler_123_1";
const job = {
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "push",
  GITHUB_JOB: "automatic_cycles",
  GITHUB_REF: ref,
  GITHUB_REPOSITORY: "ZOOKA-AI/platform",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_RUN_ID: "123",
  GITHUB_SHA: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  GITHUB_WORKFLOW: "QA automatic scheduler cycles",
  GITHUB_WORKFLOW_REF: `ZOOKA-AI/platform/.github/workflows/qa-scheduler-cycles.yml@${ref}`,
  GITHUB_WORKSPACE: process.cwd(),
  PAID_GENERATION_ENABLED: "false",
  RUNNER_ENVIRONMENT: "github-hosted",
  SCHEDULER_PG_CONTAINER: "a".repeat(64),
  DATABASE_URL: `postgresql://ci:ci@127.0.0.1:5432/${database}`,
};

test("only the exact hosted scheduler job can select its run-specific database", () => {
  const argv = ["node", "run.mjs"];
  strictEqual(requireHostedJob(job, argv).database, database);
  throws(() => requireHostedJob(job, [...argv, "--local"]), /dedicated/);
  for (const change of [
    { GITHUB_ACTIONS: undefined },
    { RUNNER_ENVIRONMENT: "self-hosted" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_JOB: "other" },
    { GITHUB_WORKFLOW: "other" },
    { GITHUB_WORKFLOW_REF: "other" },
    { GITHUB_REF: "refs/heads/main" },
    { GITHUB_REPOSITORY: "other/platform" },
    { GITHUB_WORKSPACE: "/" },
    { GITHUB_SHA: "0".repeat(40) },
    { GITHUB_RUN_ID: "124" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { SCHEDULER_PG_CONTAINER: undefined },
    { PGHOST: "localhost" },
    { DATABASE_URL: "postgresql://ci:ci@127.0.0.1:5432/ci" },
    { PAID_GENERATION_ENABLED: "true" },
  ]) {
    throws(() => requireHostedJob({ ...job, ...change }, argv), /dedicated/);
  }
});

test("read-only preflight rejects a different cluster, extra databases or prior objects", async () => {
  const databases = {
    [database]: false,
    postgres: false,
    template0: true,
    template1: true,
  };
  const check = (change) =>
    verifyCluster(
      async (sql) => {
        strictEqual(sql.join("").trim().startsWith("select "), true);
        return [
          {
            identity_ok: true,
            system_id: "123",
            databases,
            empty: true,
            ...change,
          },
        ];
      },
      database,
      "123"
    );
  await check({});
  await rejects(check({ identity_ok: false }), /cluster/);
  await rejects(check({ system_id: "456" }), /cluster/);
  await rejects(
    check({ databases: { ...databases, existing: false } }),
    /inventory/
  );
  await rejects(
    check({ databases: { ...databases, template1: false } }),
    /inventory/
  );
  await rejects(check({ empty: false }), /empty/);
});

test("task timestamps must fall inside the matching run and UTC runner window", () => {
  const at = (ms) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms));
  const runner = { launchedAt: at(0), observedAt: at(7) };
  const run = {
    started_at: at(1),
    finished_at: at(6),
    executed_task_ids: ["task"],
    repaired_task_ids: [],
  };
  const execution = {
    taskId: "task",
    startedAt: at(2),
    claimedAt: at(3),
    reportedAt: at(4),
    finishedAt: at(5),
  };
  const check = (patch) =>
    verifyRunWindow(run, [{ ...execution, ...patch }], runner);
  check({});
  check({ startedAt: at(1), reportedAt: at(3), finishedAt: at(6) });
  check({ reportedAt: at(6), finishedAt: at(6) });
  for (const patch of [
    { startedAt: at(0) },
    { reportedAt: at(2) },
    { reportedAt: at(7), finishedAt: at(7) },
    { finishedAt: at(7) },
    { claimedAt: null },
    { reportedAt: new Date(Number.NaN) },
  ]) {
    throws(() => check(patch), /ordered within their run/);
  }
  throws(() => check({ taskId: "another" }), /verified execution/);
  const idle = { ...run, executed_task_ids: [] };
  verifyRunWindow(idle, [], runner);
  throws(
    () => verifyRunWindow({ ...idle, started_at: at(-1) }, [], runner),
    /observation window/
  );
  throws(
    () => verifyRunWindow({ ...idle, finished_at: at(8) }, [], runner),
    /observation window/
  );
});

test("lease repair closes the attempt then reports the task in the matching restart run", () => {
  const at = (ms) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms));
  const runner = { launchedAt: at(0), observedAt: at(7) };
  const run = {
    started_at: at(1),
    finished_at: at(6),
    executed_task_ids: [],
    repaired_task_ids: ["expired"],
  };
  const repair = { taskId: "expired", finishedAt: at(2), reportedAt: at(3) };
  const check = (patch) =>
    verifyRunWindow(run, [{ ...repair, ...patch }], runner);
  check({});
  check({ finishedAt: at(1), reportedAt: at(6) });
  check({ finishedAt: at(3), reportedAt: at(3) });
  for (const patch of [
    { finishedAt: null },
    { reportedAt: null },
    { finishedAt: new Date(Number.NaN) },
    { reportedAt: "invalid" },
    { finishedAt: at(0) },
    { reportedAt: at(7) },
    { finishedAt: at(4) },
  ]) {
    throws(() => check(patch), /ordered within their restart run/);
  }
  throws(() => check({ taskId: "other" }), /verified repair/);
  throws(() => verifyRunWindow(run, [], runner), /verified repair/);
});
