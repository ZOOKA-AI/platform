import { afterEach, describe, expect, it, vi } from "vitest";

const credential = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveWorkspaceCredential: credential.resolve,
  // Present so a regression that reached for the shared token would be visible.
  resolvePlatformCredential: vi.fn(() => {
    throw new Error("the shared platform token must never be used for the database audit");
  }),
}));

import { parseAuditLog, parsePlanLog, runDbAudit } from "@/lib/agents/worker-tools/db-audit";

const NOW = Date.parse("2026-12-12T09:00:00Z");
const token = ["gho_", "x".repeat(36)].join("");
const ts = "2026-12-12T08:55:00.0000000Z ";
const auditLog = [
  `${ts}AUDIT rls_disabled_tables {"count":0,"items":[]}`,
  `${ts}AUDIT anon_grant_tables {"count":0,"items":[]}`,
  `${ts}AUDIT bypassrls_roles {"count":0,"items":[]}`,
  `${ts}AUDIT_DONE checks=3 errors=0`,
].join("\n");

type Call = { url: string; method: string; body?: string };

function github(runs: Array<Record<string, unknown>>, log: string, options: { dispatchStatus?: number; afterDispatch?: Array<Record<string, unknown>> } = {}) {
  const calls: Call[] = [];
  let dispatched = false;
  const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
    if (url.includes("/dispatches")) {
      dispatched = true;
      return new Response(null, { status: options.dispatchStatus ?? 204 });
    }
    if (url.includes("/workflows/db-migrate-production.yml/runs")) {
      return Response.json({ workflow_runs: dispatched && options.afterDispatch ? options.afterDispatch : runs });
    }
    if (/\/runs\/\d+\/jobs$/.test(url)) return Response.json({ jobs: [{ id: 77, name: "audit" }] });
    if (/\/runs\/\d+$/.test(url)) return Response.json((options.afterDispatch ?? runs)[0]);
    if (url.endsWith("/jobs/77/logs")) return new Response(log);
    return new Response("unexpected", { status: 500 });
  });
  return { fetchImpl, calls };
}

const context = (fetchImpl: typeof fetch, payload: Record<string, unknown> = {}) => ({
  organizationId: "org-1",
  agentId: "agent-1",
  payload,
  signal: new AbortController().signal,
  fetchImpl,
});

afterEach(() => vi.clearAllMocks());

describe("db_audit_readonly", () => {
  it("refuses without the workspace's own GitHub connection and never uses the shared token", async () => {
    credential.resolve.mockResolvedValue({ ok: false, error: "not_connected", detail: "none" });
    const { fetchImpl, calls } = github([], auditLog);
    const result = await runDbAudit(context(fetchImpl as never), { now: () => NOW });
    expect(result).toMatchObject({ ok: false, error: "not_connected" });
    expect(calls).toHaveLength(0);
  });

  it("reuses a successful audit from the last six hours instead of dispatching", async () => {
    credential.resolve.mockResolvedValue({ ok: true, token, source: "workspace" });
    const { fetchImpl, calls } = github(
      [{ id: 5, display_title: "db-migrate-production audit", status: "completed", conclusion: "success", created_at: "2026-12-12T08:00:00Z", html_url: "https://github.com/run/5" }],
      auditLog
    );
    const result = await runDbAudit(context(fetchImpl as never), { now: () => NOW });
    expect(result).toMatchObject({ ok: true, evidence: { check: "audit", runId: 5, reused: true } });
    expect(result.ok && result.summary).toMatch(/passed/);
    expect(calls.some((call) => call.url.includes("/dispatches"))).toBe(false);
    // The token is only ever sent to GitHub's API.
    for (const call of fetchImpl.mock.calls) expect(String(call[0])).toMatch(/^https:\/\/api\.github\.com\//);
  });

  it("dispatches only a read-only mode: any other requested check becomes the audit", async () => {
    credential.resolve.mockResolvedValue({ ok: true, token, source: "workspace" });
    let clock = NOW;
    const { fetchImpl, calls } = github([], auditLog, {
      afterDispatch: [{ id: 9, display_title: "db-migrate-production audit", status: "completed", conclusion: "success", created_at: new Date(NOW).toISOString() }],
    });
    const result = await runDbAudit(context(fetchImpl as never, { check: "apply", files: "x.sql", confirm: "APPLY" }), {
      now: () => (clock += 1_000),
      pollMs: 1,
    });
    expect(result).toMatchObject({ ok: true, evidence: { runId: 9, reused: false } });
    const dispatch = calls.find((call) => call.url.includes("/dispatches"));
    expect(JSON.parse(dispatch?.body ?? "{}")).toEqual({ ref: "main", inputs: { mode: "audit" } });
  });

  it("reports a run that has not finished as pending, never as a result", async () => {
    credential.resolve.mockResolvedValue({ ok: true, token, source: "workspace" });
    let clock = NOW;
    const running = [{ id: 11, display_title: "db-migrate-production audit", status: "in_progress", conclusion: null, created_at: new Date(NOW - 30_000).toISOString(), html_url: "https://github.com/run/11" }];
    const { fetchImpl } = github(running, auditLog);
    const result = await runDbAudit(context(fetchImpl as never), { now: () => (clock += 10_000), pollMs: 1, waitMs: 30_000 });
    expect(result).toMatchObject({ ok: false, error: "audit_pending" });
    expect(result.ok ? "" : result.summary).toContain("https://github.com/run/11");
  });

  it("a failed check is a failure, never an empty clean-looking result", async () => {
    credential.resolve.mockResolvedValue({ ok: true, token, source: "workspace" });
    const { fetchImpl } = github(
      [{ id: 5, display_title: "db-migrate-production audit", status: "completed", conclusion: "success", created_at: "2026-12-12T08:00:00Z" }],
      `${ts}AUDIT rls_disabled_tables {"count":0,"items":[]}\n${ts}AUDIT_ERROR anon_grant_tables permission denied\n${ts}AUDIT_DONE checks=2 errors=1`
    );
    const result = await runDbAudit(context(fetchImpl as never), { now: () => NOW });
    expect(result).toMatchObject({ ok: false, error: "audit_failed" });
    expect(result.ok ? "" : result.summary).toContain("anon_grant_tables");
  });

  it("names exposed objects, and redacts anything credential-shaped in the log", async () => {
    credential.resolve.mockResolvedValue({ ok: true, token, source: "workspace" });
    const leaked = ["ghp_", "y".repeat(36)].join("");
    const { fetchImpl } = github(
      [{ id: 5, display_title: "db-migrate-production audit", status: "completed", conclusion: "success", created_at: "2026-12-12T08:00:00Z" }],
      `${ts}AUDIT anon_grant_tables {"count":1,"items":[{"name":"Leaky","note":"${leaked}"}]}\n${ts}AUDIT_DONE checks=1 errors=0`
    );
    const result = await runDbAudit(context(fetchImpl as never), { now: () => NOW });
    expect(result.ok && result.summary).toContain("anon_grant_tables=1");
    expect(JSON.stringify(result)).not.toContain(leaked);
  });

  it("reads the migration plan when asked", async () => {
    credential.resolve.mockResolvedValue({ ok: true, token, source: "workspace" });
    const { fetchImpl } = github(
      [{ id: 6, display_title: "db-migrate-production plan", status: "completed", conclusion: "success", created_at: "2026-12-12T08:00:00Z" }],
      `${ts}\n${ts}Plan\n${ts}  - pending/0091_x.sql: missing public.X, public.Y\n${ts}Note: other files`
    );
    const result = await runDbAudit(context(fetchImpl as never, { check: "plan" }), { now: () => NOW });
    expect(result).toMatchObject({ ok: true, evidence: { check: "plan", pending: [{ file: "pending/0091_x.sql", missing: ["public.X", "public.Y"] }] } });
  });
});

describe("log parsers", () => {
  it("parse audit and plan lines and ignore everything else", () => {
    expect(parseAuditLog(auditLog)).toMatchObject({ done: true, errors: [], findings: [{ check: "rls_disabled_tables", count: 0 }, {}, {}] });
    expect(parsePlanLog(`${ts}Every table created by a migration file exists.`)).toEqual({ pending: [], clean: true });
    expect(parseAuditLog("AUDIT x not-json")).toMatchObject({ findings: [], errors: [] });
  });
});
