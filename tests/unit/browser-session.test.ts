import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, test, vi } from "vitest";

import { assessUrl, loopbackAllowed } from "@/lib/browser/url-policy";
// biome-ignore lint/performance/noNamespaceImport: Drizzle receives the entire schema object.
import * as schema from "@/lib/db/schema";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

/**
 * Browser sessions: what may be reached, and who may touch them.
 *
 * Two separate questions are tested without a browser. The URL policy decides whether a browser may
 * be pointed somewhere, and the lifecycle decides whether this caller may act on this session. Both
 * are places where a plausible-looking implementation leaks: a policy that trusts the hostname is
 * defeated by a name that resolves inwards, and a lifecycle that trusts the route is defeated by an
 * id from another workspace.
 */

const holder = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle>,
  requireScope: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    if (holder.requireScope) {
      const active = commanderActiveDb();
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.ok(active, "browser storage must use an active phase");
      return active;
    }
    return commanderActiveDb() ?? holder.db;
  },
}));

// The runtime is replaced so these tests exercise the state machine, not Chromium. A real launch is
// covered by the acceptance run.
const fakeRuntime = vi.hoisted(() => ({
  live: true,
  closeConfirmed: true,
  binding: "",
  mismatch: false,
  reattach: null as
    | null
    | (() => Promise<{ ok: true; adopted: "existing_tab" }>),
  crashed: null as string | null,
  openFails: false,
  clicks: 0,
  types: 0,
  requireUnscopedRuntime: false,
}));

function requireNoActivePhase() {
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  assert.equal(
    commanderActiveDb(),
    null,
    "browser operations must run outside a database phase"
  );
}

vi.mock("@/lib/browser/runtime", () => ({
  browserRuntime: () => ({
    open: async () => {
      if (fakeRuntime.requireUnscopedRuntime) {
        requireNoActivePhase();
      }
      fakeRuntime.binding = crypto.randomUUID();
      return fakeRuntime.openFails
        ? { ok: false, code: "launch_failed", message: "test" }
        : { ok: true, targetBinding: fakeRuntime.binding };
    },
    close: async () => {
      if (fakeRuntime.requireUnscopedRuntime) {
        requireNoActivePhase();
      }
      return fakeRuntime.closeConfirmed;
    },
    reattach: () => fakeRuntime.reattach?.(),
    forgetClosed: () => undefined,
    observe: () => (fakeRuntime.live ? () => true : null),
    has: (_id: string, _org: string, binding?: string) =>
      fakeRuntime.live && !(binding && fakeRuntime.mismatch),
    health: () => ({ live: fakeRuntime.live, crashed: fakeRuntime.crashed }),
    version: () => "test",
    navigate: async (url: string) => {
      if (fakeRuntime.requireUnscopedRuntime) {
        // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
        assert.equal(commanderActiveDb(), null);
      }
      return { ok: true, url, title: "Example", status: 200 };
    },
    clickPoint: async () => {
      fakeRuntime.clicks += 1;
      return { ok: true, url: "https://example.com/second" };
    },
    typeKeys: async () => {
      fakeRuntime.types += 1;
      return { ok: true, url: "https://example.com/" };
    },
    scroll: async () => ({ ok: true, scrollY: 400 }),
    screenshot: async () => ({
      ok: false,
      code: "not_running",
      message: "test",
    }),
  }),
}));

import {
  agentMayAct,
  applyInput,
  BrowserControlError,
  type Caller,
  canControl,
  controlSession,
  createSession,
  expireDueSessions,
  findBroken,
  finishBrowserStep,
  getSession,
  listEvents,
  listSessions,
  nextStatus,
  recoverSession,
  reserveBrowserStep,
  sessionTarget,
} from "@/lib/browser/sessions";

const ORG_A = "10000000-1111-4111-8111-111111111111";
const ORG_B = "10000000-2222-4222-8222-222222222222";
const OWNER = "aaaaaaaa-1111-4111-8111-111111111111";
const STRANGER = "bbbbbbbb-2222-4222-8222-222222222222";
const PROJECT_A = "11111111-1111-4111-8111-111111111111";
const PROJECT_B = "22222222-2222-4222-8222-222222222222";

const ownerA: Caller = { userId: OWNER, organizationId: ORG_A, role: "owner" };
const strangerA: Caller = {
  userId: STRANGER,
  organizationId: ORG_A,
  role: "member",
};
const ownerB: Caller = {
  userId: "cccccccc-3333-4333-8333-333333333333",
  organizationId: ORG_B,
  role: "owner",
};

let pg: PGlite;

beforeEach(async () => {
  holder.requireScope = false;
  fakeRuntime.requireUnscopedRuntime = false;
  pg = new PGlite();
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
    for (const part of readFileSync(
      join(process.cwd(), "lib/db/migrations", file),
      "utf8"
    ).split("--> statement-breakpoint")) {
      if (part.trim()) {
        await pg.exec(part);
      }
    }
  }
  await pg.exec(
    'create table "OrganizationMember" ("organizationId" uuid not null, "userId" uuid not null, role text); alter table "AgentTask" add column "actorUserId" uuid;'
  );
  await pg.query(
    `insert into "OrganizationMember" values ($1,$2,'owner'),($1,$3,'member'),($4,$5,'owner')`,
    [ORG_A, OWNER, STRANGER, ORG_B, ownerB.userId]
  );
  holder.db = drizzle(pg, { schema });
  await pg.query(
    `insert into "AgentProject"(id,"organizationId",name) values ($1,$3,'A'), ($2,$4,'B')`,
    [PROJECT_A, PROJECT_B, ORG_A, ORG_B]
  );
});

afterEach(async () => {
  await pg.close();
});

describe("what the browser may reach", () => {
  const publicDns = async () => ["93.184.216.34"];

  test("a normal public site is allowed", async () => {
    const result = await assessUrl("https://example.com/path?q=1", {
      resolve: publicDns,
    });
    assert.equal(result.ok, true);
  });

  test("cloud metadata is refused, which is the whole point of the policy", async () => {
    const literal = await assessUrl("http://169.254.169.254/latest/meta-data/");
    assert.equal(literal.ok, false);
    if (!literal.ok) {
      assert.equal(literal.reason, "private_address");
    }

    // The same target hidden behind a name: the URL looks public, the answer is not.
    const disguised = await assessUrl(
      "https://metadata.internal.example.com/",
      {
        resolve: async () => ["169.254.169.254"],
      }
    );
    assert.equal(disguised.ok, false);
    if (!disguised.ok) {
      assert.equal(disguised.reason, "private_address");
    }
  });

  test("private and loopback addresses are refused", async () => {
    for (const url of [
      "http://127.0.0.1:5432/",
      "http://localhost/",
      "http://10.0.0.4/",
      "http://192.168.1.1/",
      "http://172.16.0.1/",
      "http://[::1]/",
      "http://100.64.0.1/",
    ]) {
      const result = await assessUrl(url);
      assert.equal(result.ok, false, `${url} should be refused`);
    }
  });

  test("a name answering with a public and a private address is refused", async () => {
    const result = await assessUrl("https://mixed.example.com/", {
      resolve: async () => ["93.184.216.34", "127.0.0.1"],
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "private_address");
    }
  });

  test("other protocols, credentialed URLs and internal suffixes are refused", async () => {
    for (const [url, reason] of [
      ["file:///etc/passwd", "protocol_not_allowed"],
      ["ftp://example.com/x", "protocol_not_allowed"],
      ["https://user:pass@example.com/", "credentials_in_url"],
      ["https://service.internal/", "host_not_allowed"],
      ["not a url", "invalid_url"],
      ["", "empty_url"],
    ] as const) {
      const result = await assessUrl(url);
      assert.equal(result.ok, false, `${url} should be refused`);
      if (!result.ok) {
        assert.equal(result.reason, reason);
      }
    }
  });

  test("loopback needs a named port and an explicit acknowledgement, and never in a deployment", () => {
    const ack = {
      BROWSER_ALLOW_LOOPBACK: "4517",
      BROWSER_LOOPBACK_ACKNOWLEDGED: "1",
    };
    assert.equal(loopbackAllowed("4517", ack), true);
    assert.equal(loopbackAllowed("4518", ack), false, "only the named port");
    assert.equal(
      loopbackAllowed("4517", { BROWSER_ALLOW_LOOPBACK: "4517" }),
      false,
      "no acknowledgement, no loopback"
    );
    assert.equal(
      loopbackAllowed("4517", { ...ack, VERCEL_ENV: "production" }),
      false,
      "not on Vercel production"
    );
    assert.equal(
      loopbackAllowed("4517", { ...ack, ZOOKA_ENV: "production" }),
      false,
      "not in a declared production"
    );
    assert.equal(
      loopbackAllowed("4517", { ...ack, VERCEL_ENV: "preview" }),
      true,
      "a preview may run against a local site"
    );
  });

  test("a DNS failure is a refusal, not an attempt", async () => {
    const result = await assessUrl("https://does-not-exist.example/", {
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "dns_lookup_failed");
    }
  });
});

describe("who may control a session", () => {
  test("the lifecycle only allows the transitions it declares", () => {
    assert.equal(nextStatus("created", "start"), "ready");
    assert.equal(nextStatus("ready", "start"), null);
    assert.equal(nextStatus("running", "pause"), "paused");
    assert.equal(nextStatus("paused", "resume"), "running");
    assert.equal(nextStatus("ready", "take_over"), "taken_over");
    assert.equal(nextStatus("taken_over", "return_control"), "running");
    assert.equal(
      nextStatus("stopped", "resume"),
      null,
      "a stopped session cannot be resumed"
    );
    assert.equal(nextStatus("expired", "start"), null);
  });

  test("the agent is stopped by pause, take-over, expiry and every ending", () => {
    const future = new Date(Date.now() + 600_000);
    assert.deepEqual(
      agentMayAct({
        status: "running",
        controlHolder: "agent",
        expiresAt: future,
      }),
      { ok: true }
    );
    assert.deepEqual(
      agentMayAct({
        status: "ready",
        controlHolder: "agent",
        expiresAt: future,
      }),
      { ok: true }
    );
    assert.deepEqual(
      agentMayAct({
        status: "paused",
        controlHolder: "agent",
        expiresAt: future,
      }),
      {
        ok: false,
        reason: "session_paused",
      }
    );
    assert.deepEqual(
      agentMayAct({
        status: "taken_over",
        controlHolder: "human",
        expiresAt: future,
      }),
      {
        ok: false,
        reason: "human_has_control",
      }
    );
    assert.deepEqual(
      agentMayAct({
        status: "stopped",
        controlHolder: "agent",
        expiresAt: future,
      }),
      {
        ok: false,
        reason: "session_ended",
      }
    );
    assert.deepEqual(
      agentMayAct({
        status: "running",
        controlHolder: "agent",
        expiresAt: new Date(Date.now() - 1),
      }),
      {
        ok: false,
        reason: "session_expired",
      }
    );
  });

  test("ownership never grants a workspace owner or admin another person's session", () => {
    assert.equal(canControl({ ownerId: OWNER }, ownerA), true);
    assert.equal(canControl({ ownerId: OWNER }, strangerA), false);
    assert.equal(
      canControl({ ownerId: OWNER }, { ...strangerA, role: "admin" }),
      false
    );
    assert.equal(
      canControl({ ownerId: OWNER }, { ...strangerA, role: "owner" }),
      false
    );
  });

  test("a session is only visible inside its own workspace", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    assert.ok(await getSession(ORG_A, session.id, OWNER));
    assert.equal(
      await getSession(ORG_B, session.id, ownerB.userId),
      null,
      "another workspace sees nothing"
    );
    assert.equal((await listSessions(ORG_B, ownerB.userId)).length, 0);
  });

  test("another workspace cannot drive a session, and cannot tell it exists", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await assert.rejects(
      () =>
        controlSession({
          caller: ownerB,
          sessionId: session.id,
          action: "stop",
        }),
      (error: unknown) =>
        error instanceof BrowserControlError &&
        error.code === "session_not_found"
    );
  });

  test("a member who does not own the session is refused, with its own reason", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await assert.rejects(
      () =>
        controlSession({
          caller: strangerA,
          sessionId: session.id,
          action: "take_over",
        }),
      (error: unknown) =>
        error instanceof BrowserControlError &&
        error.code === "session_not_found"
    );
  });

  test("control follows the stored state, not the request", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    // Still 'created': pause is not a legal action yet, so the route cannot force it.
    await assert.rejects(
      () =>
        controlSession({
          caller: ownerA,
          sessionId: session.id,
          action: "pause",
        }),
      (error: unknown) =>
        error instanceof BrowserControlError &&
        error.code === "cannot_pause_from_created"
    );
    const started = await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "start",
    });
    assert.equal(started.session.status, "ready");
    const paused = await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "pause",
    });
    assert.equal(paused.session.status, "paused");
    const taken = await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "take_over",
    });
    assert.equal(taken.session.status, "taken_over");
    assert.equal(taken.session.controlHolder, "human");
    const returned = await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "return_control",
    });
    assert.equal(returned.session.controlHolder, "agent");
    const stopped = await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "stop",
    });
    assert.equal(stopped.session.status, "stopped");
    await assert.rejects(
      () =>
        controlSession({
          caller: ownerA,
          sessionId: session.id,
          action: "resume",
        }),
      (error: unknown) =>
        error instanceof BrowserControlError && error.code === "session_ended"
    );
  });

  test("an expired session cannot be driven and is swept to expired", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await pg.query(
      `update "BrowserSession" set "expiresAt" = now() - interval '1 minute' where id = $1`,
      [session.id]
    );
    await assert.rejects(
      () =>
        controlSession({
          caller: ownerA,
          sessionId: session.id,
          action: "start",
        }),
      (error: unknown) =>
        error instanceof BrowserControlError && error.code === "session_expired"
    );
    // Trying to drive it already expired it, which is the stronger guarantee: the refusal does not
    // leave an expired session looking alive.
    const after = await getSession(ORG_A, session.id, OWNER);
    assert.equal(after?.status, "expired");

    // The sweep is what catches a session nobody tried to touch.
    const idle = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await pg.query(
      `update "BrowserSession" set "expiresAt" = now() - interval '5 minutes' where id = $1`,
      [idle.id]
    );
    const swept = await expireDueSessions(ORG_A, OWNER);
    assert.equal(swept, 1);
    assert.equal((await getSession(ORG_A, idle.id, OWNER))?.status, "expired");
  });

  test("a person can only touch the page while holding control", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "start",
    });
    assert.equal(
      (await getSession(ORG_A, session.id, OWNER))?.controlHolder,
      "agent"
    );

    // The agent holds control: a human click is refused rather than interleaved with its steps.
    await assert.rejects(
      () =>
        applyInput({
          generation: fakeRuntime.binding,
          caller: ownerA,
          sessionId: session.id,
          command: { kind: "click", x: 10, y: 10 },
        }),
      (error: unknown) =>
        error instanceof BrowserControlError &&
        error.code === "agent_has_control"
    );

    // A member who does not own the session cannot drive it even after take-over.
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "take_over",
    });
    await assert.rejects(
      () =>
        applyInput({
          generation: fakeRuntime.binding,
          caller: strangerA,
          sessionId: session.id,
          command: { kind: "click", x: 10, y: 10 },
        }),
      (error: unknown) =>
        error instanceof BrowserControlError &&
        error.code === "session_not_found"
    );

    // With control, the click is dispatched and recorded as the person's own step.
    fakeRuntime.clicks = 0;
    const applied = await applyInput({
      generation: fakeRuntime.binding,
      caller: ownerA,
      sessionId: session.id,
      command: { kind: "click", x: 100, y: 30 },
    });
    assert.equal(applied.executed, "click");
    assert.equal(
      fakeRuntime.clicks,
      1,
      "the click reached the runtime exactly once"
    );
    const events = await listEvents(ORG_A, session.id, OWNER, 20);
    assert.ok(
      events.some(
        (event) => event.kind === "human_click" && event.actor === "human"
      )
    );
  });

  test("a dead browser is reported as broken, not shown as alive", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "start",
    });
    fakeRuntime.live = false;
    fakeRuntime.crashed = "page_crashed";
    const broken = await findBroken(ORG_A, OWNER);
    assert.equal(broken.length, 1);
    assert.equal(broken[0].reason, "page_crashed");
    // A person cannot drive a session whose browser is gone.
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "take_over",
    }).catch(() => undefined);
    await assert.rejects(
      () =>
        applyInput({
          generation: fakeRuntime.binding,
          caller: ownerA,
          sessionId: session.id,
          command: { kind: "type", text: "x" },
        }),
      (error: unknown) => error instanceof BrowserControlError
    );
    fakeRuntime.live = true;
    fakeRuntime.crashed = null;
  });

  test("recovery relaunches the browser on the same record, and refuses a failed launch honestly", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "start",
    });
    fakeRuntime.crashed = "page_crashed";

    const recovered = await recoverSession({
      caller: ownerA,
      sessionId: session.id,
    });
    assert.equal(recovered.session.status, "ready");
    const events = await listEvents(ORG_A, session.id, OWNER, 30);
    assert.ok(events.some((event) => event.kind === "session_recovered"));

    // A launch that fails leaves the record failed with a reason, never "recovered".
    fakeRuntime.crashed = "page_closed";
    fakeRuntime.openFails = true;
    await assert.rejects(
      () => recoverSession({ caller: ownerA, sessionId: session.id }),
      (error: unknown) =>
        error instanceof BrowserControlError && error.code === "recovery_failed"
    );
    assert.equal(
      (await getSession(ORG_A, session.id, OWNER))?.status,
      "failed"
    );
    assert.equal(
      (await getSession(ORG_A, session.id, OWNER))?.lastError,
      "launch_failed"
    );
    fakeRuntime.openFails = false;
    fakeRuntime.crashed = null;
    fakeRuntime.live = true;
  });

  test("a stopped session cannot be recovered back to life", async () => {
    const session = await createSession({
      organizationId: ORG_A,
      ownerId: OWNER,
      projectId: PROJECT_A,
    });
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "start",
    });
    await controlSession({
      caller: ownerA,
      sessionId: session.id,
      action: "stop",
    });
    await assert.rejects(
      () => recoverSession({ caller: ownerA, sessionId: session.id }),
      (error: unknown) =>
        error instanceof BrowserControlError && error.code === "session_ended"
    );
  });

  test("the database refuses a project from another workspace", async () => {
    await assert.rejects(() =>
      createSession({
        organizationId: ORG_A,
        ownerId: OWNER,
        projectId: PROJECT_B,
      })
    );
  });
});

async function afterClosedRequest<T>(work: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let result!: Promise<T>;
  await runWithCommanderDb({ closedRequest: true }, async () => {
    result = ready.then(work);
  });
  release();
  return result;
}

function storagePhases(failCommitAt = -1) {
  let count = 0;
  return async <T>(work: () => Promise<T>): Promise<T> => {
    const number = ++count;
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(commanderActiveDb(), null);
    const lifetime = { active: true };
    try {
      return await holder.db.transaction(async (tx) => {
        const value = await runWithCommanderDb(tx, work, lifetime);
        if (number === failCommitAt) {
          throw new Error("synthetic_commit_failure");
        }
        return value;
      });
    } finally {
      lifetime.active = false;
    }
  };
}

test("streamed browser control commits storage phases while runtime operations remain outside them", async () => {
  const session = await createSession({
    organizationId: ORG_A,
    ownerId: OWNER,
    projectId: PROJECT_A,
    startUrl: "https://example.com",
  });
  holder.requireScope = true;
  fakeRuntime.requireUnscopedRuntime = true;
  try {
    const started = await afterClosedRequest(() =>
      controlSession({
        caller: ownerA,
        sessionId: session.id,
        action: "start",
        runDb: storagePhases(),
      })
    );
    assert.equal(started.session.status, "ready");
    const stopped = await afterClosedRequest(() =>
      controlSession({
        caller: ownerA,
        sessionId: session.id,
        action: "stop",
        runDb: storagePhases(),
      })
    );
    assert.equal(stopped.session.status, "stopped");
  } finally {
    holder.requireScope = false;
  }
  assert.deepEqual(
    (await listEvents(ORG_A, session.id, OWNER)).map((event) => event.kind),
    ["session_started", "session_stopped"]
  );
});

test("a failed browser settlement commit returns no success and rolls back both status and event", async () => {
  const session = await createSession({
    organizationId: ORG_A,
    ownerId: OWNER,
    projectId: PROJECT_A,
  });
  holder.requireScope = true;
  fakeRuntime.requireUnscopedRuntime = true;
  try {
    await assert.rejects(
      afterClosedRequest(() =>
        controlSession({
          caller: ownerA,
          sessionId: session.id,
          action: "start",
          runDb: storagePhases(3),
        })
      ),
      /synthetic_commit_failure/
    );
  } finally {
    holder.requireScope = false;
  }
  assert.equal((await getSession(ORG_A, session.id, OWNER))?.status, "created");
  assert.deepEqual(await listEvents(ORG_A, session.id, OWNER), []);
});

test("a late input cannot execute after the other worker returns control during reattachment", async () => {
  const row = await createSession({ organizationId: ORG_A, ownerId: OWNER });
  const ref = { caller: ownerA, sessionId: row.id };
  await controlSession({ ...ref, action: "start" });
  await controlSession({ ...ref, action: "take_over" });
  fakeRuntime.live = false;
  fakeRuntime.clicks = 0;
  vi.stubEnv("BROWSER_CDP_URL", "ws://127.0.0.1:1/fixture");
  fakeRuntime.reattach = async () => {
    await controlSession({ ...ref, action: "return_control" });
    fakeRuntime.live = true;
    return { ok: true, adopted: "existing_tab" };
  };
  try {
    await assert.rejects(
      () =>
        applyInput({
          ...ref,
          generation: fakeRuntime.binding,
          command: { kind: "click", x: 8, y: 9 },
        }),
      /session_changed/
    );
    assert.equal(fakeRuntime.clicks, 0);
  } finally {
    fakeRuntime.reattach = null;
    fakeRuntime.live = true;
    vi.unstubAllEnvs();
  }
});

test("an in-flight agent dispatch excludes takeover and duplicate dispatch until settlement", async () => {
  const row = await createSession({ organizationId: ORG_A, ownerId: OWNER });
  const ref = { caller: ownerA, sessionId: row.id };
  await controlSession({ ...ref, action: "start" });
  await reserveBrowserStep(ownerA, row.id);
  await assert.rejects(
    () => controlSession({ ...ref, action: "take_over" }),
    /action_in_progress/
  );
  await assert.rejects(
    () => reserveBrowserStep(ownerA, row.id),
    /action_in_progress/
  );
  await finishBrowserStep(ORG_A, row.id, OWNER);
  assert.equal(
    (await controlSession({ ...ref, action: "take_over" })).session.status,
    "taken_over"
  );
  await assert.rejects(
    () => reserveBrowserStep(ownerA, row.id),
    /session_changed/
  );
});

test("failed remote termination blocks access without claiming closure and allows only a cleanup retry", async () => {
  const row = await createSession({ organizationId: ORG_A, ownerId: OWNER });
  const ref = { caller: ownerA, sessionId: row.id };
  await controlSession({ ...ref, action: "start" });
  vi.stubEnv("BROWSER_CDP_URL", "");
  try {
    fakeRuntime.live = false;
    await assert.rejects(
      () => controlSession({ ...ref, action: "stop" }),
      /termination_unconfirmed/
    );
    const pending = await getSession(ORG_A, row.id, OWNER);
    assert.equal(pending?.status, "stopping");
    assert.equal(pending?.endedAt, null);
    assert.ok(pending);
    assert.equal(agentMayAct(pending).ok, false);
    await assert.rejects(() => recoverSession(ref), /cannot_recover/);
    fakeRuntime.live = true;
    fakeRuntime.closeConfirmed = false;
    await assert.rejects(
      () => controlSession({ ...ref, action: "stop" }),
      /termination_unconfirmed/
    );
    assert.equal(
      (await listEvents(ORG_A, row.id, OWNER)).some(
        (e) => e.kind === "session_stopped"
      ),
      false
    );
    fakeRuntime.closeConfirmed = true;
    assert.equal(
      (await controlSession({ ...ref, action: "stop" })).session.status,
      "stopped"
    );
  } finally {
    fakeRuntime.closeConfirmed = true;
    fakeRuntime.live = true;
    vi.unstubAllEnvs();
  }
});

test("only one simultaneous starter claims the tab before launch", async () => {
  const session = await createSession({
    organizationId: ORG_A,
    ownerId: OWNER,
  });
  const start = () =>
    controlSession({ caller: ownerA, sessionId: session.id, action: "start" });
  const results = await Promise.allSettled([start(), start()]);
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1
  );
  assert.deepEqual(
    (await listEvents(ORG_A, session.id, OWNER)).map((event) => event.kind),
    ["session_started"]
  );
  assert.equal((await getSession(ORG_A, session.id, OWNER))?.status, "ready");
});

test("recovery cannot reuse a stale handle when closing it was not confirmed", async () => {
  const session = await createSession({
    organizationId: ORG_A,
    ownerId: OWNER,
  });
  const ref = { caller: ownerA, sessionId: session.id };
  await controlSession({ ...ref, action: "start" });
  const prior = await sessionTarget(ORG_A, session.id, OWNER);
  fakeRuntime.mismatch = true;
  fakeRuntime.closeConfirmed = false;
  try {
    await assert.rejects(() => recoverSession(ref), /termination_unconfirmed/);
    assert.equal(
      (await getSession(ORG_A, session.id, OWNER))?.status,
      "stopping"
    );
    assert.equal(fakeRuntime.binding, prior);
    assert.equal(
      (await listEvents(ORG_A, session.id, OWNER)).some(
        (e) => e.kind === "session_recovered"
      ),
      false
    );
  } finally {
    fakeRuntime.mismatch = false;
    fakeRuntime.closeConfirmed = true;
  }
});
test("resuming a human session requires a new takeover and rejects input from its old frame", async () => {
  const session = await createSession({
    organizationId: ORG_A,
    ownerId: OWNER,
  });
  const ref = { caller: ownerA, sessionId: session.id };
  await controlSession({ ...ref, action: "start" });
  await controlSession({ ...ref, action: "take_over" });
  const generation = fakeRuntime.binding;
  const replacement = await recoverSession(ref);
  assert.equal(replacement.session.status, "paused");
  await controlSession({ ...ref, action: "take_over" });
  fakeRuntime.clicks = 0;
  await assert.rejects(
    () =>
      applyInput({
        ...ref,
        generation,
        command: { kind: "click", x: 15, y: 25 },
      }),
    /session_changed/
  );
  assert.equal(fakeRuntime.clicks, 0);
});

test("expiry blocks access and retries cleanup before recording an ended session", async () => {
  const row = await createSession({ organizationId: ORG_A, ownerId: OWNER });
  await controlSession({ caller: ownerA, sessionId: row.id, action: "start" });
  await pg.query(
    `update "BrowserSession" set "expiresAt" = now() - interval '1 minute' where id = $1`,
    [row.id]
  );
  fakeRuntime.closeConfirmed = false;
  try {
    assert.equal(await expireDueSessions(ORG_A, OWNER), 0);
    const waiting = await getSession(ORG_A, row.id, OWNER);
    assert.equal(waiting?.status, "stopping");
    assert.equal(waiting?.endedAt, null);
    assert.equal(
      (await listEvents(ORG_A, row.id, OWNER)).at(-1)?.kind,
      "cleanup_pending"
    );
    assert.equal(await expireDueSessions(ORG_A, OWNER), 0);
    fakeRuntime.closeConfirmed = true;
    await pg.query(
      `update "BrowserSession" set "lastSeenAt" = now() - interval '2 minutes' where id = $1`,
      [row.id]
    );
    assert.equal(await expireDueSessions(ORG_A, OWNER), 1);
    assert.equal((await getSession(ORG_A, row.id, OWNER))?.status, "expired");
    assert.equal(
      (await listEvents(ORG_A, row.id, OWNER)).at(-1)?.kind,
      "session_expired"
    );
  } finally {
    fakeRuntime.closeConfirmed = true;
  }
});
