import { rejects, strictEqual, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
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
