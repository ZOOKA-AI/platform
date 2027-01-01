import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { expect, test, vi } from "vitest";
import { commanderActiveDb } from "@/lib/db/tenant-context";
import { startTestSite } from "../../acceptance/browser-test-site.mjs";

let localDb;
let identity;
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return commanderActiveDb() ?? localDb;
  },
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => null,
}));
vi.mock("@/lib/agents/command-center", () => ({
  authenticateAgent: async () => null,
}));
vi.mock("@/lib/agents/auth", async (original) => ({
  ...(await original()),
  resolveCaller: async () => identity,
}));

test("chat tools and both layouts control only their bound Chromium tab", async ({
  onTestFinished,
}) => {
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
  await pg.exec(
    'CREATE TABLE "Chat"(id uuid primary key, "userId" uuid, "organizationId" uuid,visibility text, "deletedAt" timestamp)'
  );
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
  const temp = await mkdtemp(join(tmpdir(), "v6-chat-"));
  onTestFinished(() => rm(temp, { recursive: true, force: true }));
  const site = await startTestSite(0);
  onTestFinished(() => site.close());
  const port = String(site.address().port);
  const url = `http://127.0.0.1:${port}/`;
  const root = resolve("scripts/qa/v6-chat");
  const config = {
    root,
    configFile: false,
    envFile: false,
    logLevel: "error",
    resolve: { alias: { "@": resolve(".") } },
    esbuild: { jsx: "automatic" },
    css: { postcss: resolve(".") },
    build: { outDir: join(temp, "dist") },
    preview: { host: "127.0.0.1", port: 0 },
  };
  await build(config);
  const server = await preview(config);
  onTestFinished(() => server.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const options = process.env.QA_LOCAL_CHROMIUM
    ? { executablePath: process.env.QA_LOCAL_CHROMIUM }
    : { channel: "chromium" };
  const remote = await chromium.launchPersistentContext(
    join(temp, "chromium"),
    {
      ...options,
      args: [
        "--remote-debugging-port=0",
        "--remote-debugging-address=127.0.0.1",
      ],
    }
  );
  onTestFinished(() => remote.close());
  const [cdpPort] = String(
    await readFile(join(temp, "chromium", "DevToolsActivePort"))
  ).split(/\r?\n/);
  if (!/^\d+$/.test(cdpPort)) {
    throw new Error("Missing fixture debug port");
  }
  vi.stubEnv("BROWSER_CDP_URL", `http://127.0.0.1:${cdpPort}`);
  vi.stubEnv("BROWSERLESS_TOKEN", "");
  vi.stubEnv("BROWSERBASE_API_KEY", "");
  vi.stubEnv("BROWSER_ALLOW_LOOPBACK", port);
  vi.stubEnv("BROWSER_LOOPBACK_ACKNOWLEDGED", "1");
  vi.stubEnv("BROWSER_EVIDENCE_DIR", join(temp, "evidence"));
  const { browserRuntime } = await import("@/lib/browser/runtime");
  const { createBrowserTools } = await import("@/lib/ai/tools/browser");
  const { GET } = await import(
    "@/app/api/workspace/browser/sessions/[id]/frame/route"
  );
  const { POST: control } = await import(
    "@/app/api/workspace/browser/sessions/[id]/control/route"
  );
  const { POST: input } = await import(
    "@/app/api/workspace/browser/sessions/[id]/input/route"
  );
  const { sessionTarget } = await import("@/lib/browser/sessions");
  const runtime = browserRuntime();
  onTestFinished(() => runtime.closeAll());
  const userId = randomUUID(),
    organizationId = randomUUID(),
    chatId = randomUUID(),
    other = randomUUID();
  const owner = { kind: "owner", userId, organizationId, role: "owner" };
  identity = owner;
  for (const id of [chatId, other]) {
    await pg.query('insert into "Chat" values ($1,$2,$3,$4,null)', [
      id,
      userId,
      organizationId,
      "private",
    ]);
  }
  const tools = (id = chatId, turnId = "turn", newTurn = true) =>
    createBrowserTools({
      organizationId,
      userId,
      chat: { chatId: id, turnId, newTurn },
    });
  // A private Chat row alone does not authorize opening a browser session.
  const nonMember = await tools().browserNavigate.execute({ url });
  expect(nonMember.ok).toBe(false);
  expect(runtime.activeSessions()).toBe(0);
  await pg.query('INSERT INTO "Organization" (id) VALUES ($1)', [
    organizationId,
  ]);
  await pg.query(
    'INSERT INTO "OrganizationMember" ("organizationId", "userId", role) VALUES ($1, $2, $3)',
    [organizationId, userId, "owner"]
  );
  // Exercise the actual owner predicate directly so a stale fixture schema
  // cannot be hidden by browser tool error normalization.
  const { listSessions } = await import("@/lib/browser/sessions");
  expect(await listSessions(organizationId, userId)).toEqual([]);
  const task = tools();
  const unknown = await tools(randomUUID()).browserNavigate.execute({ url });
  expect(unknown.ok).toBe(false);
  expect(runtime.activeSessions()).toBe(0);
  const first = await task.browserNavigate.execute({ url });
  const diagnostic = first.ok
    ? undefined
    : JSON.stringify({
        result: first,
        sessions: (
          await pg.query('SELECT status, "lastError" FROM "BrowserSession"')
        ).rows,
      });
  expect(first, diagnostic).toMatchObject({ ok: true, status: 200 });
  const id = first.sessionId;
  const second = await tools(other).browserNavigate.execute({ url });
  expect(second.ok).toBe(true);
  expect(second.sessionId).not.toBe(id);
  const ctx = { params: Promise.resolve({ id }) };
  const command = (handler, body) =>
    handler(
      new Request(origin, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      ctx
    );
  for (const actor of [
    { ...owner, userId: randomUUID() },
    { ...owner, organizationId: randomUUID() },
  ]) {
    identity = actor;
    expect((await GET(new Request(origin), ctx)).status).toBe(404);
    expect((await command(control, { action: "take_over" })).status).toBe(404);
    expect((await command(input, { kind: "scroll", deltaY: 100 })).status).toBe(
      404
    );
  }
  identity = owner;
  expect((await command(input, { kind: "scroll", deltaY: 100 })).status).toBe(
    409
  );
  const client = await chromium.launch(options);
  onTestFinished(() => client.close());
  const page = await client.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  const frames = [];
  await page.route("**/api/workspace/browser/sessions/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const requested = path.match(
      /^\/api\/workspace\/browser\/sessions\/([^/]+)\/(frame|input|control)$/
    );
    expect(requested?.[1]).toBe(id);
    const handler = path.endsWith("/frame")
      ? GET
      : path.endsWith("/control")
        ? control
        : input;
    const response = await handler(
      new Request(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: req.postData(),
      }),
      { params: Promise.resolve({ id: requested[1] }) }
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    if (handler === GET && response.ok) {
      expect(response.headers.get("x-browser-generation")).toBe(
        await sessionTarget(organizationId, id, userId)
      );
      frames.push([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]);
    }
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      body: bytes,
    });
  });
  await page.goto(`${origin}/?id=${id}`);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const next = (name) =>
    button(name)
      .waitFor({ state: "visible" })
      .catch(async (e) => {
        if (process.env.QA_SCREEN_DIR) {
          await page.screenshot({
            path: join(process.env.QA_SCREEN_DIR, "failed.png"),
          });
        }
        throw e;
      });
  const image = page.locator("img");
  await next("التحكم");
  expect(frames[0]).toEqual([1366, 900]);
  if (process.env.QA_SCREEN_DIR) {
    await page.screenshot({
      path: join(process.env.QA_SCREEN_DIR, "agent.png"),
    });
  }
  await button("إيقاف مؤقت").tap();
  await next("استئناف");
  expect(await tools().browserRead.execute({})).toMatchObject({
    ok: false,
    reason: "session_paused",
  });
  await button("التحكم").tap();
  await next("إعادة التحكم لزوكا");
  expect(await tools().browserNavigate.execute({ url })).toMatchObject({
    ok: false,
    reason: "human_has_control",
  });
  expect(runtime.activeSessions()).toBe(2);
  const oldFrame = await GET(new Request(origin), ctx);
  expect(oldFrame.ok).toBe(true);
  const stale = await input(
    new Request(origin, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-browser-generation": "previous-tab",
      },
      body: JSON.stringify({ kind: "click", x: 20, y: 10 }),
    }),
    ctx
  );
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: "session_changed" });
  await button("عرض الهاتف").tap();
  await next("عرض الكمبيوتر");
  expect(frames.at(-1)).toEqual([390, 844]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
  if (process.env.QA_SCREEN_DIR) {
    await page.screenshot({
      path: join(process.env.QA_SCREEN_DIR, "phone.png"),
    });
  }
  await page.getByRole("textbox").fill("اختبار");
  await button("كتابة").tap();
  await next("عرض الكمبيوتر");
  await button("Enter").tap();
  await expect
    .poll(async () => (await runtime.read(id, organizationId, {})).text)
    .toContain("submitted:اختبار");
  await next("عرض الكمبيوتر");
  await image.tap({ position: { x: 16, y: 10 } });
  await expect
    .poll(async () => (await runtime.read(id, organizationId, {})).url)
    .toBe(`${url}second`);
  await next("إعادة التحكم لزوكا");
  await button("إعادة التحكم لزوكا").tap();
  await next("التحكم");
  expect(await tools().browserRead.execute({})).toMatchObject({
    ok: true,
    sessionId: id,
    url: `${url}second`,
  });
  expect(await tools(other).browserRead.execute({})).toMatchObject({
    ok: true,
    sessionId: second.sessionId,
    url,
  });
  expect(
    await readdir(join(temp, "evidence")).catch((e) =>
      e.code === "ENOENT" ? [] : null
    )
  ).toEqual([]);
  // Only explicit evidence requests may write a PNG. Check actual pixels
  // on the other tab for all three sensitive field types, with empty values.
  const evidenceRuntime = new runtime.constructor({
    ...runtime.config,
    evidenceDir: join(temp, "evidence"),
  });
  onTestFinished(() => evidenceRuntime.closeAll());
  expect(
    await evidenceRuntime.reattach(
      second.sessionId,
      organizationId,
      process.env.BROWSER_CDP_URL,
      () => sessionTarget(organizationId, second.sessionId, userId)
    )
  ).toMatchObject({ ok: true });
  const sample = evidenceRuntime.sessions.get(second.sessionId).page;
  await sample.evaluate(() => {
    for (const [index, autocomplete] of [
      "current-password",
      "one-time-code",
      "billing cc-number",
    ].entries()) {
      const el = document.createElement("input");
      el.type = index === 0 ? "password" : "text";
      el.autocomplete = autocomplete;
      el.style.cssText = `position:fixed;top:${120 + index * 40}px;left:20px;width:90px;height:25px;z-index:9999`;
      document.body.append(el);
    }
  });
  await sample.evaluate(async () => {
    const child = document.createElement("iframe");
    child.style.cssText =
      "position:fixed;top:250px;left:20px;width:150px;height:125px;z-index:9999;border:0";
    child.srcdoc =
      '<style>body{margin:0}input{display:block;width:100px;height:40px;box-sizing:border-box}</style><input type="password"><input autocomplete="one-time-code"><input autocomplete="billing cc-number">';
    await new Promise((resolve) => {
      child.onload = () => resolve();
      document.body.append(child);
    });
  });
  // Add another frame after Playwright's mask list was assembled. Neither
  // the streamed nor the recorded image may use the now-incomplete list.
  const screenshot = sample.screenshot.bind(sample);
  const addFrame = async (options) => {
    await sample.evaluate(async () => {
      const child = document.createElement("iframe");
      child.style.cssText =
        "position:fixed;top:380px;left:20px;width:150px;height:50px;z-index:9999;border:0";
      child.srcdoc =
        '<style>body{margin:0}input{width:100px;height:45px;background:green}</style><input autocomplete="one-time-code">';
      await new Promise((resolve) => {
        child.onload = () => resolve();
        document.body.append(child);
      });
    });
    return screenshot(options);
  };
  const listeners = sample.listenerCount("frameattached");
  const capture = vi
    .spyOn(sample, "screenshot")
    .mockImplementationOnce(addFrame);
  const live = await evidenceRuntime.frame(second.sessionId, organizationId);
  expect(capture).toHaveBeenCalledTimes(2);
  capture.mockImplementationOnce(addFrame);
  const saved = await evidenceRuntime.screenshot(
    second.sessionId,
    organizationId,
    "masked"
  );
  expect(live.ok && saved.ok).toBe(true);
  expect(capture).toHaveBeenCalledTimes(4);
  for (const png of [live.data, await readFile(saved.path)]) {
    const masked = await page.evaluate(async (data) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], {
          type: "image/png",
        })
      );
      const canvas = document.createElement("canvas");
      canvas.height = 400;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      image.close();
      return [130, 170, 210, 260, 300, 340, 390].every(
        (y) =>
          context.getImageData(30, y, 1, 1).data.join(",") === "255,0,255,255"
      );
    }, png.toString("base64"));
    expect(masked).toBe(true);
  }
  // Continued churn must not leak the last attempt or write a second file.
  capture.mockImplementation(addFrame);
  expect(await evidenceRuntime.frame(second.sessionId, organizationId)).toEqual(
    { ok: false, code: "frame_unavailable" }
  );
  expect(
    await evidenceRuntime.screenshot(
      second.sessionId,
      organizationId,
      "unstable"
    )
  ).toMatchObject({ ok: false, code: "screenshot_failed" });
  expect(await readdir(join(temp, "evidence", organizationId))).toHaveLength(1);
  // Remove a real frame after its mask has been resolved. Simulate a
  // rejected screenshot on that attempt to exercise both transport outcomes
  // consistently across Chromium releases.
  const detachFrame = async () => {
    const detached = sample.waitForEvent("framedetached");
    await sample.evaluate(() =>
      document.querySelector("iframe:last-of-type").remove()
    );
    await detached;
    throw new Error("Frame was detached");
  };
  capture
    .mockClear()
    .mockImplementation(screenshot)
    .mockImplementationOnce(detachFrame);
  const retried = await evidenceRuntime.frame(second.sessionId, organizationId);
  expect(retried.ok).toBe(true);
  expect(capture).toHaveBeenCalledTimes(2);
  capture.mockImplementationOnce(detachFrame);
  const recorded = await evidenceRuntime.screenshot(
    second.sessionId,
    organizationId,
    "detached"
  );
  expect(recorded.ok).toBe(true);
  expect(capture).toHaveBeenCalledTimes(4);
  expect(await readdir(join(temp, "evidence", organizationId))).toHaveLength(2);
  capture.mockRejectedValueOnce(new Error("unrelated failure"));
  expect(await evidenceRuntime.frame(second.sessionId, organizationId)).toEqual(
    { ok: false, code: "frame_unavailable" }
  );
  expect(capture).toHaveBeenCalledTimes(5);
  expect(sample.listenerCount("frameattached")).toBe(listeners);
  capture.mockRestore();
  const alternate = new runtime.constructor();
  onTestFinished(() => alternate.closeAll());
  const lookup = () => sessionTarget(organizationId, id, userId);
  expect(
    await alternate.reattach(
      id,
      organizationId,
      process.env.BROWSER_CDP_URL,
      () => sessionTarget(organizationId, second.sessionId, userId)
    )
  ).toMatchObject({ ok: false, code: "unverified_browser_target" });
  expect(
    await alternate.reattach(
      id,
      organizationId,
      process.env.BROWSER_CDP_URL,
      lookup
    )
  ).toMatchObject({ ok: true, adopted: "existing_tab" });
  expect((await alternate.read(id, organizationId)).url).toBe(`${url}second`);
  // Playwright closes local Page objects when CDP disconnects. That
  // is insufficient for a receipt because Chromium can still serve the tab.
  const disconnected = new runtime.constructor();
  expect(
    await disconnected.reattach(
      id,
      organizationId,
      process.env.BROWSER_CDP_URL,
      lookup
    )
  ).toMatchObject({ ok: true });
  await disconnected.browser.close();
  expect(disconnected.has(id, organizationId)).toBe(false);
  expect(await disconnected.close(id)).toBe(false);
  expect((await runtime.read(id, organizationId)).url).toBe(`${url}second`);
  const { recoverSession } = await import("@/lib/browser/sessions");
  const { ensureLiveBrowser } = await import("@/lib/browser/resume");
  onTestFinished(() => disconnected.closeAll());
  expect(
    await ensureLiveBrowser(
      { sessionId: id, organizationId, lookupBinding: lookup },
      disconnected
    )
  ).toMatchObject({ ok: true, adopted: "existing_tab" });
  expect((await disconnected.read(id, organizationId)).url).toBe(
    `${url}second`
  );
  const beforeRecovery = await lookup();
  const secondPage = await recoverSession({
    caller: owner,
    sessionId: second.sessionId,
  });
  expect(secondPage.navigatedTo).toBe(url);
  // Hold the old lookup across the entire replacement in the same process.
  // It must reject the stale request and leave the new tab usable.
  const staleLookup = Promise.withResolvers();
  const delayed = ensureLiveBrowser(
    { sessionId: id, organizationId, lookupBinding: () => staleLookup.promise },
    runtime
  );
  // A lookup that starts AFTER open but BEFORE the recovery commit still
  // sees the old database binding. It must reject without closing anything.
  const navigate = runtime.navigate.bind(runtime);
  const duringOpen = vi
    .spyOn(runtime, "navigate")
    .mockImplementationOnce(async (...args) => {
      expect(await lookup()).toBe(beforeRecovery);
      expect(
        await ensureLiveBrowser(
          { sessionId: id, organizationId, lookupBinding: lookup },
          runtime
        )
      ).toMatchObject({ ok: false, code: "session_changed" });
      return navigate(...args);
    });
  try {
    await recoverSession({ caller: owner, sessionId: id });
    expect(duringOpen).toHaveBeenCalledOnce();
  } finally {
    duringOpen.mockRestore();
  }
  const fresh = await lookup();
  expect(fresh).not.toEqual(beforeRecovery);
  expect((await command(control, { action: "take_over" })).status).toBe(200);
  expect((await GET(new Request(origin), ctx)).status).toBe(200);
  staleLookup.resolve(beforeRecovery);
  expect(await delayed).toMatchObject({ ok: false, code: "session_changed" });
  expect(runtime.has(id, organizationId, fresh)).toBe(true);
  const scroll = (generation) =>
    input(
      new Request(origin, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-browser-generation": generation,
        },
        body: JSON.stringify({ kind: "scroll", deltaY: 20 }),
      }),
      ctx
    );
  expect((await scroll(beforeRecovery)).status).toBe(409);
  expect((await scroll(fresh)).status).toBe(200);
  expect((await GET(new Request(origin), ctx)).status).toBe(200);
  expect((await command(control, { action: "return_control" })).status).toBe(
    200
  );
  expect(
    await ensureLiveBrowser(
      { sessionId: id, organizationId, lookupBinding: lookup },
      alternate
    )
  ).toMatchObject({ ok: false, code: "session_changed" });
  expect(alternate.has(id, organizationId)).toBe(false);
  expect(
    await ensureLiveBrowser(
      { sessionId: id, organizationId, lookupBinding: lookup },
      alternate
    )
  ).toMatchObject({ ok: true, adopted: "existing_tab" });
  // Recovery reopens the last URL. Only the persisted new target is valid.
  expect(alternate.has(id, organizationId, beforeRecovery)).toBe(false);
  expect(alternate.has(id, organizationId, await lookup())).toBe(true);
  expect((await alternate.read(id, organizationId)).url).toBe(`${url}second`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/?lang=en&id=${id}`);
  await next("Take control");
  if (process.env.QA_SCREEN_DIR) {
    await page.screenshot({
      path: join(process.env.QA_SCREEN_DIR, "desktop.png"),
    });
  }
  await button("End").click();
  await page.getByText("Session ended or inaccessible").waitFor();
  expect((await GET(new Request(origin), ctx)).status).toBe(410);
  expect((await tools().browserNavigate.execute({ url })).ok).toBe(false);
  expect((await task.browserNavigate.execute({ url })).ok).toBe(false);
  expect(runtime.activeSessions()).toBe(1);
  expect(errors).toEqual([]);
});
