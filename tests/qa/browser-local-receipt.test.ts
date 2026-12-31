import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { expect, test, vi } from "vitest";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import { schema } from "../unit/drizzle-fixture";

// Substitute only the DB transport. The test exercises the real tool, ORM,
// session controls, local Chromium, screenshot and receipt lookup together.
const store = vi.hoisted(() => ({
  db: null as ReturnType<typeof drizzle> | null,
}));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return commanderActiveDb() ?? store.db;
  },
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (_identity: unknown, work: () => Promise<unknown>) =>
    store.db?.transaction((tx) => runWithCommanderDb(tx, work)),
}));

async function setupStorage(pg: PGlite) {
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
    const text = await readFile(join("lib/db/migrations", file), "utf8");
    for (const part of text.split("--> statement-breakpoint")) {
      if (part.trim()) {
        await pg.exec(part);
      }
    }
  }
  await pg.exec(`
    create table "OrganizationMember" ("organizationId" uuid, "userId" uuid);
    alter table "AgentTask" add column "actorUserId" uuid;
  `);
  store.db = drizzle(pg, { schema });
}

const invoke = (tool: unknown, args: Record<string, string>) =>
  (
    tool as {
      execute: (
        input: Record<string, string>
      ) => Promise<Record<string, unknown>>;
    }
  ).execute(args);

test("creates one local receipt, isolates it, and honors human handoff and stop", async () => {
  const directory = await mkdtemp(join(tmpdir(), "local-zooka-browser-"));
  const pg = new PGlite();
  const marker = randomUUID();
  const site = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Private QA</title><main>${marker}</main>`);
  });
  for (const name of [
    "BROWSER_CDP_URL",
    "BROWSERBASE_API_KEY",
    "BROWSERBASE_PROJECT_ID",
    "BROWSERLESS_TOKEN",
  ]) {
    vi.stubEnv(name, undefined);
  }
  vi.stubEnv("BROWSER_EVIDENCE_DIR", directory);
  const { browserRuntime } = await import("@/lib/browser/runtime");
  const runtime = browserRuntime();
  try {
    await setupStorage(pg);
    await new Promise<void>((resolve, reject) => {
      site.once("error", reject);
      site.listen(0, "127.0.0.1", resolve);
    });
    const address = site.address();
    if (!address || typeof address === "string") {
      throw new Error("Missing fixture address");
    }
    vi.stubEnv("BROWSER_ALLOW_LOOPBACK", String(address.port));
    vi.stubEnv("BROWSER_LOOPBACK_ACKNOWLEDGED", "1");
    const { createBrowserTools } = await import("@/lib/ai/tools/browser");
    const { controlSession, listEvidence, listEvents, getSession } =
      await import("@/lib/browser/sessions");
    const caller = {
      organizationId: randomUUID(),
      userId: randomUUID(),
      role: "member",
    };
    const otherWorkspace = randomUUID();
    await pg.query(
      'insert into "OrganizationMember" values ($1, $2), ($3, $2)',
      [caller.organizationId, caller.userId, otherWorkspace]
    );
    const tools = createBrowserTools(caller);
    const url = `http://127.0.0.1:${address.port}/`;
    const page = await invoke(tools.browserNavigate, { url });
    expect(page).toMatchObject({ ok: true, url, title: "Private QA" });
    expect(runtime.engine()).toBe("local_chromium");
    const sessionId = String(page.sessionId);
    expect(await invoke(tools.browserRead, { selector: "main" })).toMatchObject(
      { ok: true, text: marker, sessionId }
    );
    const shot = await invoke(tools.browserScreenshot, {
      label: "local-fixture",
    });
    const evidence = await listEvidence(
      caller.organizationId,
      sessionId,
      caller.userId
    );
    expect(evidence).toHaveLength(1);
    const [row] = evidence;
    expect(shot).toMatchObject({
      ok: true,
      sessionId,
      bytes: row.bytes,
      evidenceUrl: `/api/workspace/browser/sessions/${sessionId}/evidence/${row.id}`,
    });
    expect(shot).not.toHaveProperty("path");
    const png = await readFile(row.path);
    expect(png.length).toBe(row.bytes);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(
      await listEvidence(otherWorkspace, sessionId, caller.userId)
    ).toEqual([]);
    expect(
      await getSession(otherWorkspace, sessionId, caller.userId)
    ).toBeNull();
    expect(
      (await listEvents(caller.organizationId, sessionId, caller.userId))
        .map((e) => e.kind)
        .slice(-3)
    ).toEqual(["navigate", "read", "screenshot"]);
    await controlSession({ caller, sessionId, action: "take_over" });
    expect(await invoke(tools.browserRead, {})).toMatchObject({
      ok: false,
      reason: "human_has_control",
    });
    await controlSession({ caller, sessionId, action: "stop" });
    expect(runtime.activeSessions()).toBe(0);
    expect(
      (await getSession(caller.organizationId, sessionId, caller.userId))
        ?.status
    ).toBe("stopped");
  } finally {
    await runtime.closeAll();
    site.close();
    await pg.close();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});
