import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { expect, test, vi } from "vitest";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { detectImageType } from "@/lib/uploads";
import { startTestSite } from "../../acceptance/browser-test-site.mjs";

// Supply only the database handle. Keep the real transaction phases, session
// store, agent tools, URL policy and Chromium driver in the same run.
let localDb;
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return commanderActiveDb() ?? localDb;
  },
}));

test("agent browser uses local Chromium and keeps form data and evidence workspace-scoped", {
  timeout: 90_000,
}, async ({ onTestFinished }) => {
  const pg = new PGlite();
  onTestFinished(() => pg.close());
  for (const file of [
    "0027_agent_command_center.sql",
    "pending/0028_agent_tenant_scope.sql",
    "pending/0033_decision_audit_uniqueness.sql",
    "pending/0038_schedule_and_agent_model.sql",
    "pending/0040_agent_tools_and_instructions.sql",
    "pending/0041_workspace_projects.sql",
    "pending/0042_project_documents.sql",
    "pending/0043_browser_sessions.sql",
  ]) {
    await pg.exec(await readFile(join("lib/db/migrations", file), "utf8"));
  }
  await pg.exec(`
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "OrganizationMember" (
      "organizationId" uuid NOT NULL REFERENCES "Organization"(id),
      "userId" uuid NOT NULL,
      role text NOT NULL DEFAULT 'member',
      PRIMARY KEY ("organizationId", "userId")
    );
  `);
  // Mirror the actor column read by browserOwnerPredicate (migration 0083).
  // This fixture does not replay all personal connector policies.
  await pg.exec(
    'ALTER TABLE "AgentTask" ADD COLUMN IF NOT EXISTS "actorUserId" uuid'
  );
  localDb = drizzle(pg);

  const site = await startTestSite(0);
  onTestFinished(() => site[Symbol.asyncDispose]());
  const onRequest = vi.fn();
  site.on("request", onRequest);
  const port = String(site.address().port);
  const url = `http://127.0.0.1:${port}/`;
  const evidence = await mkdtemp(join(tmpdir(), "V6 اختبار "));
  onTestFinished(() => rm(evidence, { recursive: true, force: true }));

  // The runtime reads its configuration at import time. Never use a provider.
  onTestFinished(() => vi.unstubAllEnvs());
  vi.stubEnv("BROWSER_CDP_URL", "");
  vi.stubEnv("BROWSERLESS_TOKEN", "");
  vi.stubEnv("BROWSERBASE_API_KEY", "");
  vi.stubEnv("BROWSER_EVIDENCE_DIR", evidence);
  vi.stubEnv("BROWSER_ALLOW_LOOPBACK", port);
  vi.stubEnv("BROWSER_LOOPBACK_ACKNOWLEDGED", "0");
  const { browserRuntime } = await import("@/lib/browser/runtime");
  const { createBrowserTools } = await import("@/lib/ai/tools/browser");
  const { listEvidence, listEvents, listSessions } = await import(
    "@/lib/browser/sessions"
  );
  const runtime = browserRuntime();
  onTestFinished(() => runtime.closeAll());

  const organizationId = randomUUID();
  const otherOrganizationId = randomUUID();
  const userId = randomUUID();
  for (const workspace of [organizationId, otherOrganizationId]) {
    await pg.query('INSERT INTO "Organization" (id) VALUES ($1)', [workspace]);
    await pg.query(
      'INSERT INTO "OrganizationMember" ("organizationId", "userId", role) VALUES ($1, $2, $3)',
      [workspace, userId, "owner"]
    );
  }
  // Surface any missing owner-predicate schema before testing URL refusal.
  expect(await listSessions(organizationId, userId)).toEqual([]);
  const tools = createBrowserTools({ organizationId, userId });
  const denied = await tools.browserNavigate.execute({ url });
  expect(denied).toMatchObject({
    ok: false,
    code: "url_refused:private_address",
  });
  expect(onRequest).not.toHaveBeenCalled();
  expect(runtime.engine()).toBe("local_chromium");

  vi.stubEnv("BROWSER_LOOPBACK_ACKNOWLEDGED", "1");
  const { sessionId } = denied;
  expect(sessionId).toBeTruthy();
  expect(await tools.browserNavigate.execute({ url })).toMatchObject({
    ok: true,
    status: 200,
    title: "صفحة الاختبار",
    sessionId,
    url,
  });
  expect(tools.browserType.needsApproval).toBe(true);
  expect(tools.browserClick.needsApproval).toBe(true);
  const text = "اختبار Windows";
  expect(
    await tools.browserType.execute({ selector: "#name", text })
  ).toMatchObject({ ok: true, sessionId });
  expect(await tools.browserClick.execute({ selector: "#go" })).toMatchObject({
    ok: true,
    sessionId,
  });
  const readResult = { selector: "#result" };
  expect(await tools.browserRead.execute(readResult)).toMatchObject({
    sessionId,
    text: `submitted:${text}`,
  });

  const other = createBrowserTools({
    organizationId: otherOrganizationId,
    userId,
  });
  const second = await other.browserNavigate.execute({ url });
  expect(second).toMatchObject({ ok: true, status: 200, url });
  expect(second.sessionId).not.toBe(sessionId);
  expect(await other.browserRead.execute(readResult)).toMatchObject({
    text: "—",
  });
  expect(await tools.browserRead.execute(readResult)).toMatchObject({
    sessionId,
    text: `submitted:${text}`,
  });
  expect(await runtime.read(sessionId, otherOrganizationId)).toMatchObject({
    ok: false,
    code: "session_owned_by_another_workspace",
  });

  const shot = await tools.browserScreenshot.execute({
    label: "QA: نموذج/Windows",
  });
  expect(shot).toMatchObject({ ok: true, sessionId });
  const [row] = await listEvidence(organizationId, sessionId, userId);
  expect(shot.evidenceUrl).toBe(
    `/api/workspace/browser/sessions/${sessionId}/evidence/${row.id}`
  );
  expect(dirname(row.path)).toBe(join(evidence, organizationId));
  expect(basename(row.path)).toMatch(/^[\w-]+\.png$/);
  const bytes = await readFile(row.path);
  expect(detectImageType(bytes)?.extension).toBe("png");
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.length).toBe(shot.bytes);
  expect(bytes.length).toBe(row.bytes);
  expect(await listEvidence(otherOrganizationId, sessionId, userId)).toEqual(
    []
  );
  expect(await listEvidence(organizationId, sessionId, randomUUID())).toEqual(
    []
  );
  expect(await listEvents(organizationId, sessionId, randomUUID())).toEqual([]);
  const events = await listEvents(organizationId, sessionId, userId);
  expect(events.find((event) => event.kind === "type")?.detail).toEqual({
    selector: "#name",
    chars: text.length,
  });
  expect(JSON.stringify(events)).not.toContain(text);
});
