// Read-only evidence for the PR head, not an approval or deployment command.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function gateState(sha, run, jobs) {
  if (!run || run.head_sha !== sha || run.event !== "pull_request") return "NOT VERIFIED";
  if (run.conclusion === "action_required") return "BLOCKED";
  if (run.status !== "completed") return "NOT VERIFIED";
  if (run.conclusion !== "success") return "BLOCKED";
  const gate = jobs.find((job) => job.name === "gate");
  if (!gate || gate.conclusion !== "success" || !gate.steps?.length) return "NOT VERIFIED";
  if (gate.steps.some((step) => ["failure", "cancelled", "timed_out"].includes(step.conclusion))) return "BLOCKED";
  for (const name of ["TypeScript", "Build", "Apply migrations", "Unit and integration suites",
    "Tenant runtime path - shared handle isolates tenants on the runtime role",
    "Evidence guard - critical security suites must execute and pass"]) {
    if (!gate.steps.some((step) => step.name === name && step.conclusion === "success")) return "NOT VERIFIED";
  }
  return "TEST VERIFIED";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const number = process.argv[2];
  if (!/^[1-9]\d*$/.test(number ?? "")) throw new Error("Usage: node scripts/release/check-pr-gate.mjs PR_NUMBER");
  const api = (path) => JSON.parse(execFileSync("gh", ["api", `repos/ZOOKA-AI/platform/${path}`], { encoding: "utf8" }));
  const { head } = api(`pulls/${number}`);
  const { workflow_runs: runs } = api(`actions/workflows/gate.yml/runs?event=pull_request&head_sha=${head.sha}&per_page=100`);
  const run = runs.find((r) => r.pull_requests?.some((pr) => pr.number === Number(number)));
  const jobs = run ? api(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`).jobs : [];
  const status = gateState(head.sha, run, jobs);
  console.log(JSON.stringify({ sha: head.sha, run: run?.html_url ?? null, jobs: jobs.length, status }));
  process.exitCode = status === "TEST VERIFIED" ? 0 : 1;
}
