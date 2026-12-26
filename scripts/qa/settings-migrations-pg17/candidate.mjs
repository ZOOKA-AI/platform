import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

export function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GIT_NO_REPLACE_OBJECTS: "1" },
    timeout: 30_000,
  });
}

// The shared recovery script can also run locally or in the PR Gate. The
// dedicated QA jobs must always supply the hosted push identity.
export function candidateSha(job) {
  const env = process.env;
  if (
    job &&
    (env.GITHUB_ACTIONS !== "true" ||
      env.GITHUB_EVENT_NAME !== "push" ||
      env.GITHUB_REPOSITORY?.toLowerCase() !== "zooka-ai/platform" ||
      env.GITHUB_REF !== "refs/heads/codex/zooka-v6-ci-only-20261225" ||
      env.GITHUB_WORKFLOW !==
        (job === "backup"
          ? "QA authenticated full backup PG17"
          : "QA migration and reporter PG17") ||
      env.GITHUB_JOB !== job ||
      env.RUNNER_ENVIRONMENT !== "github-hosted" ||
      !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? "") ||
      !env.GITHUB_WORKSPACE ||
      realpathSync(process.cwd()) !== realpathSync(env.GITHUB_WORKSPACE))
  ) {
    throw new Error("PG17 disposable CI guard refused");
  }
  const head = git("rev-parse", "--verify", "HEAD").trim();
  if (env.GITHUB_ACTIONS === "true" || env.GITHUB_SHA !== undefined) {
    if (
      !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? "") ||
      head !== env.GITHUB_SHA
    ) {
      throw new Error("PG17 checkout does not match GITHUB_SHA");
    }
  }
  return head;
}
