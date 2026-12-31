import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { git } from "./candidate.mjs";

const head = git("rev-parse", "HEAD").trim();

// Test the guard in a clean process. No database, Docker or deployment
// environment is needed, even if a negative case unexpectedly succeeds.
function check(job, overrides = {}) {
  const env = {
    PATH: process.env.PATH,
    GITHUB_ACTIONS: "true",
    GITHUB_WORKSPACE: process.cwd(),
    GITHUB_SHA: head,
    GITHUB_REPOSITORY: "ZOOKA-AI/platform",
    GITHUB_WORKFLOW:
      job === "backup"
        ? "QA authenticated full backup PG17"
        : "QA migration and reporter PG17",
    GITHUB_JOB: job,
    GITHUB_RUN_ID: "1",
    GITHUB_REF: "refs/heads/codex/zooka-v6-ci-only-20261225",
    GITHUB_EVENT_NAME: "push",
    RUNNER_ENVIRONMENT: "github-hosted",
    ...overrides,
  };
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
    import { candidateSha } from "./scripts/qa/settings-migrations-pg17/candidate.mjs";
    console.log(candidateSha(process.argv[1]));
  `,
      job,
    ],
    { env, encoding: "utf8", timeout: 5000 }
  );
}

for (const job of ["backup", "migrations", "recovery"]) {
  test(`${job} requires the full pushed SHA at HEAD`, () => {
    const accepted = check(job);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(accepted.stdout.trim(), head);
    for (const sha of [undefined, head.slice(0, 8), "f".repeat(40)]) {
      const result = check(job, { GITHUB_SHA: sha });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /checkout does not match GITHUB_SHA/);
    }
  });
}

test("rejects the wrong branch, event, repository, workflow or runner", () => {
  for (const override of [
    { GITHUB_REF: "refs/heads/main" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_REPOSITORY: "other/platform" },
    { GITHUB_JOB: "unrelated" },
    { GITHUB_WORKFLOW: "unrelated" },
    { RUNNER_ENVIRONMENT: "self-hosted" },
  ]) {
    const result = check("backup", override);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /disposable CI guard refused/);
  }
});
