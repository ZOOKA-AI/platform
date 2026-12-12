import type { WorkerTool, WorkerToolContext } from "../worker-types";
import { redact } from "../worker-types";
import { resolveWorkspaceCredential } from "../worker-credentials";

/**
 * Read-only audit of ZOOKA's production database, through the gated GitHub workflow.
 *
 * The agent never holds a database credential: it asks the repository's own
 * `db-migrate-production.yml` workflow to run `audit` (security: RLS, grants to the REST roles,
 * SECURITY DEFINER, default ACLs, BYPASSRLS, invalid indexes, unvalidated foreign keys) or `plan`
 * (migrations whose tables are missing), both read-only by construction, and reads the result
 * lines from the run's log. Only those two modes can ever be dispatched; `apply` is not reachable.
 *
 * Authorisation is GitHub's: only the workspace's *own* GitHub connection is used, never the shared
 * platform token, so the audit runs only for a person whose GitHub account may dispatch and read
 * this repository's workflows. The output names tables and roles, never row data.
 *
 * A finished run of the same mode from the last six hours is reused instead of dispatching again.
 * A run that does not finish in time is reported as pending with its link, never as a result.
 */

const REPO = "ZOOKA-AI/platform";
const WORKFLOW = "db-migrate-production.yml";
const REUSE_WINDOW_MS = 6 * 60 * 60 * 1000;
const POLL_MS = 5_000;
const WAIT_MS = 120_000;

export type DbAuditCheck = "audit" | "plan";

type Run = {
  id: number;
  display_title?: string;
  name?: string;
  status?: string;
  conclusion?: string | null;
  created_at?: string;
  html_url?: string;
};

export type AuditFinding = { check: string; count: number; items: unknown[] };

/** Parses the `AUDIT …` / `AUDIT_ERROR …` lines of a security-audit log. */
export function parseAuditLog(log: string): { findings: AuditFinding[]; errors: Array<{ check: string; message: string }>; done: boolean } {
  const findings: AuditFinding[] = [];
  const errors: Array<{ check: string; message: string }> = [];
  let done = false;
  for (const raw of log.split(/\r?\n/)) {
    // GitHub prefixes each log line with an ISO timestamp.
    const line = raw.replace(/^\d{4}-\d{2}-\d{2}T[0-9:.]+Z\s/, "");
    const ok = /^AUDIT (\w+) (\{.*\})$/.exec(line);
    if (ok) {
      try {
        const parsed = JSON.parse(ok[2]) as { count?: unknown; items?: unknown };
        findings.push({
          check: ok[1],
          count: typeof parsed.count === "number" ? parsed.count : 0,
          items: Array.isArray(parsed.items) ? parsed.items.slice(0, 50) : [],
        });
      } catch {
        errors.push({ check: ok[1], message: "unparseable audit line" });
      }
      continue;
    }
    const failed = /^AUDIT_(?:ERROR (\w+)|FATAL) (.*)$/.exec(line);
    if (failed) errors.push({ check: failed[1] ?? "connection", message: failed[2].slice(0, 300) });
    if (/^AUDIT_DONE /.test(line)) done = true;
  }
  return { findings, errors, done };
}

/** Parses the plan mode's `  - <file>: missing <tables>` lines. */
export function parsePlanLog(log: string): { pending: Array<{ file: string; missing: string[] }>; clean: boolean } {
  const pending: Array<{ file: string; missing: string[] }> = [];
  let clean = false;
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.replace(/^\d{4}-\d{2}-\d{2}T[0-9:.]+Z\s/, "");
    const row = /^\s+- ([\w./-]+\.sql): missing (.+)$/.exec(line);
    if (row) pending.push({ file: row[1], missing: row[2].split(",").map((name) => name.trim()).filter(Boolean) });
    if (/^Every table created by a migration file exists\.$/.test(line.trim())) clean = true;
  }
  return { pending, clean: clean && pending.length === 0 };
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    }, { once: true });
  });
}

export async function runDbAudit(
  context: WorkerToolContext,
  options: { now?: () => number; pollMs?: number; waitMs?: number } = {},
) {
  const { organizationId, payload, signal, fetchImpl } = context;
  const now = options.now ?? Date.now;
  const check: DbAuditCheck = payload.check === "plan" ? "plan" : "audit";
  const credential = await resolveWorkspaceCredential(organizationId, "github");
  if (!credential.ok) {
    return {
      ok: false as const,
      summary: "Connect this workspace's GitHub account (one with access to the ZOOKA repository) to run the database audit.",
      error: credential.error,
    };
  }
  const headers = {
    Authorization: `Bearer ${credential.token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "zooka-worker",
  };
  const base = `https://api.github.com/repos/${REPO}/actions`;
  const title = `db-migrate-production ${check}`;

  const listRuns = async (): Promise<Run[] | { error: string; status: number }> => {
    const response = await fetchImpl(`${base}/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=20`, { headers, signal });
    if (!response.ok) return { error: `github_${response.status}`, status: response.status };
    const body = (await response.json()) as { workflow_runs?: Run[] };
    return (body.workflow_runs ?? []).filter((run) => (run.display_title ?? run.name) === title);
  };

  let runs = await listRuns();
  if (!Array.isArray(runs)) {
    return {
      ok: false as const,
      summary: runs.status === 404
        ? "This GitHub connection cannot see the ZOOKA repository's workflows."
        : `GitHub refused to list the workflow runs (${runs.status}).`,
      error: runs.error,
    };
  }
  const recent = (run: Run) => now() - Date.parse(run.created_at ?? "") < REUSE_WINDOW_MS;
  let run = runs.find((item) => item.status === "completed" && item.conclusion === "success" && recent(item))
    ?? runs.find((item) => item.status !== "completed" && recent(item));
  let dispatched = false;

  if (!run) {
    const startedAt = now();
    const response = await fetchImpl(`${base}/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      // Only the two read-only modes can ever be requested here.
      body: JSON.stringify({ ref: "main", inputs: { mode: check } }),
      signal,
    });
    if (response.status !== 204) {
      return {
        ok: false as const,
        summary: `GitHub refused to start the read-only ${check} run (${response.status}); the connection needs permission to run workflows.`,
        error: `github_dispatch_${response.status}`,
      };
    }
    dispatched = true;
    // The new run appears in the list a few seconds later.
    const deadline = startedAt + (options.waitMs ?? WAIT_MS);
    while (!run && now() < deadline) {
      await sleep(options.pollMs ?? POLL_MS, signal);
      runs = await listRuns();
      if (Array.isArray(runs)) {
        run = runs.find((item) => Date.parse(item.created_at ?? "") >= startedAt - 60_000);
      }
    }
  }
  if (!run) {
    return { ok: false as const, summary: `The read-only ${check} run was requested but has not appeared yet; ask again shortly.`, error: "audit_pending" };
  }

  // Wait for this run to finish, within the same bounded time.
  const deadline = now() + (options.waitMs ?? WAIT_MS);
  while (run.status !== "completed" && now() < deadline) {
    await sleep(options.pollMs ?? POLL_MS, signal);
    const response = await fetchImpl(`${base}/runs/${run.id}`, { headers, signal });
    if (response.ok) run = (await response.json()) as Run;
  }
  if (run.status !== "completed") {
    return {
      ok: false as const,
      summary: `The read-only ${check} run is still in progress: ${run.html_url ?? `run ${run.id}`}. Ask again when it finishes.`,
      error: "audit_pending",
    };
  }

  const jobsResponse = await fetchImpl(`${base}/runs/${run.id}/jobs`, { headers, signal });
  if (!jobsResponse.ok) {
    return { ok: false as const, summary: `GitHub refused to list the run's jobs (${jobsResponse.status}).`, error: `github_${jobsResponse.status}` };
  }
  const jobs = ((await jobsResponse.json()) as { jobs?: Array<{ id: number; name?: string; conclusion?: string | null }> }).jobs ?? [];
  const job = jobs.find((item) => item.name === check) ?? jobs[0];
  if (!job) {
    return { ok: false as const, summary: "The run has no job to read.", error: "audit_no_job" };
  }
  const logResponse = await fetchImpl(`${base}/jobs/${job.id}/logs`, { headers, signal });
  if (!logResponse.ok) {
    return { ok: false as const, summary: `GitHub refused to return the run's log (${logResponse.status}).`, error: `github_${logResponse.status}` };
  }
  // Every line passes through redact before it can reach stored evidence.
  const log = redact(await logResponse.text());
  const source = { runId: run.id, runUrl: run.html_url ?? null, createdAt: run.created_at ?? null, reused: !dispatched, conclusion: run.conclusion ?? null };

  if (check === "plan") {
    const plan = parsePlanLog(log);
    if (run.conclusion !== "success" || (!plan.clean && plan.pending.length === 0)) {
      return { ok: false as const, summary: `The plan run did not produce a readable result (conclusion: ${run.conclusion}).`, error: "audit_failed" };
    }
    return {
      ok: true as const,
      summary: plan.clean
        ? "Every table created by a migration file exists in production."
        : `${plan.pending.length} migration file(s) have tables missing in production.`,
      evidence: { check, ...source, ...plan },
    };
  }

  const audit = parseAuditLog(log);
  // A failed query is a failure, never an empty (clean-looking) result.
  if (audit.errors.length > 0 || !audit.done || run.conclusion !== "success") {
    return {
      ok: false as const,
      summary: `The security audit did not complete: ${audit.errors.map((error) => `${error.check}: ${error.message}`).join("; ") || `conclusion ${run.conclusion}`}.`,
      error: "audit_failed",
    };
  }
  const attention = audit.findings.filter((finding) =>
    finding.count > 0 && ["rls_disabled_tables", "anon_grant_tables", "anon_grant_sequences", "definer_functions_anon_exec", "default_acl_rest_roles", "invalid_indexes", "unvalidated_foreign_keys"].includes(finding.check)
  );
  return {
    ok: true as const,
    summary: attention.length === 0
      ? `Security audit passed: ${audit.findings.length} checks, nothing exposed to the REST roles.`
      : `Security audit: ${attention.map((finding) => `${finding.check}=${finding.count}`).join(", ")}.`,
    evidence: { check, ...source, findings: audit.findings },
  };
}

export const dbAuditReadonly: WorkerTool = {
  name: "db_audit_readonly",
  readOnly: true,
  // Long enough for a fresh run (about two minutes) and the reads around it.
  timeoutMs: 170_000,
  maxAttempts: 1,
  description:
    "Read-only audit of ZOOKA's production database through the gated GitHub workflow: payload.check 'audit' (security: RLS, grants to anon/authenticated, SECURITY DEFINER, default ACLs, BYPASSRLS roles, invalid indexes, unvalidated FKs) or 'plan' (migrations whose tables are missing). Names and counts only; never writes.",
  run: (context) => runDbAudit(context),
};
