import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import {
  browserOwnerPredicate,
  ownedBrowserSessionReference,
} from "@/lib/browser/ownership";
import { browserRuntime } from "@/lib/browser/runtime";
import { db } from "@/lib/db/queries";
import {
  agentTask,
  organizationMember,
  browserEvent as schemaBrowserEvent,
  browserEvidence as schemaBrowserEvidence,
  browserSession as schemaBrowserSession,
} from "@/lib/db/schema";
import { isUuid } from "@/lib/db/tenant";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import { ensureLiveBrowser } from "./resume";

/**
 * Browser session lifecycle and control authorization.
 *
 * The status is a small state machine, and the machine is the permission model: a stopped session
 * cannot be resumed, a paused one cannot be typed into, and a session held by a person cannot be
 * driven by the agent until control is handed back. Every operation re-reads the row filtered by the
 * caller's workspace, so possession of an id is never possession of a session.
 */

export const SESSION_STATUSES = [
  "created",
  "starting",
  "ready",
  "running",
  "paused",
  "taken_over",
  "stopping",
  "stopped",
  "expired",
  "failed",
] as const;

export type SessionStatus = (typeof SESSION_STATUSES)[number];

export type ControlAction =
  "start" | "pause" | "resume" | "take_over" | "return_control" | "stop";

const TRANSITIONS: Record<ControlAction, SessionStatus[]> = {
  start: ["created", "failed"],
  pause: ["ready", "running"],
  resume: ["paused"],
  take_over: ["ready", "running", "paused"],
  return_control: ["taken_over"],
  stop: [
    "stopping",
    "created",
    "starting",
    "ready",
    "running",
    "paused",
    "taken_over",
    "failed",
  ],
};

const TERMINAL: SessionStatus[] = ["stopped", "expired"];

export class BrowserControlError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
    this.name = "BrowserControlError";
  }
}

export interface Caller {
  userId: string;
  organizationId: string;
  role: string;
}

// Streamed tools supply an authenticated transaction for each storage phase.
// Ordinary request-owned callers keep their existing scope.
type BrowserDbPhase = <T>(work: () => Promise<T>) => Promise<T>;
const currentDbPhase: BrowserDbPhase = (work) =>
  commanderActiveDb()
    ? work()
    : db.transaction((tx) => runWithCommanderDb(tx, work));

async function lockSession(
  organizationId: string,
  sessionId: string,
  ownerId: string
) {
  const [row] = await db
    .select()
    .from(schemaBrowserSession)
    .where(
      and(
        browserOwnerPredicate(organizationId, ownerId),
        eq(schemaBrowserSession.id, sessionId)
      )
    )
    .for("update");
  if (!row) {
    throw new BrowserControlError("session_not_found");
  }
  return row;
}

// Agent tools cannot keep a tenant transaction open during a browser call.
// Reserve the tab in the event log while holding the same lock as takeover.
// An interrupted call stays blocked until explicit shutdown.
async function assertIdle(
  organizationId: string,
  sessionId: string,
  ownerId: string
) {
  const [event] = await db
    .select({ kind: schemaBrowserEvent.kind })
    .from(schemaBrowserEvent)
    .where(
      and(
        eq(schemaBrowserEvent.organizationId, organizationId),
        eq(schemaBrowserEvent.sessionId, sessionId),
        ownedBrowserSessionReference(
          schemaBrowserEvent.sessionId,
          organizationId,
          ownerId
        ),
        inArray(schemaBrowserEvent.kind, ["agent_dispatch", "agent_settled"])
      )
    )
    .orderBy(desc(schemaBrowserEvent.seq))
    .limit(1);
  if (event?.kind === "agent_dispatch") {
    throw new BrowserControlError("action_in_progress");
  }
}

export async function reserveBrowserStep(caller: Caller, sessionId: string) {
  const org = caller.organizationId;
  const row = await lockSession(org, sessionId, caller.userId);
  if (
    row.ownerId !== caller.userId ||
    !agentMayAct(row).ok ||
    !browserRuntime().has(
      sessionId,
      org,
      await sessionTarget(org, sessionId, caller.userId)
    )
  ) {
    throw new BrowserControlError("session_changed");
  }
  await assertIdle(org, sessionId, caller.userId);
  await appendEvent({
    ownerId: caller.userId,
    organizationId: org,
    sessionId,
    kind: "agent_dispatch",
  });
}

export async function finishBrowserStep(
  organizationId: string,
  sessionId: string,
  ownerId: string,
  result?: unknown
) {
  const row = await lockSession(organizationId, sessionId, ownerId);
  const page = result as
    | { ok?: unknown; url?: unknown; title?: unknown }
    | undefined;
  if (
    page?.ok === true &&
    typeof page.url === "string" &&
    ["ready", "running"].includes(row.status)
  ) {
    await update(
      organizationId,
      sessionId,
      ownerId,
      {
        currentUrl: page.url,
        currentTitle:
          typeof page.title === "string" ? page.title.slice(0, 300) : null,
      },
      row.status
    );
  }
  await appendEvent({
    ownerId,
    organizationId,
    sessionId,
    kind: "agent_settled",
  });
}

export function canControl(
  session: { ownerId: string },
  caller: Caller
): boolean {
  return isUuid(caller.userId) && session.ownerId === caller.userId;
}

export function nextStatus(
  current: SessionStatus,
  action: ControlAction
): SessionStatus | null {
  if (!TRANSITIONS[action].includes(current)) {
    return null;
  }
  switch (action) {
    case "start":
      return "ready";
    case "pause":
      return "paused";
    case "resume":
      return "running";
    case "take_over":
      return "taken_over";
    case "return_control":
      return "running";
    case "stop":
      return "stopped";
    default:
      return null;
  }
}

export function isTerminal(status: string): boolean {
  return (TERMINAL as string[]).includes(status);
}

/**
 * Whether the agent may act right now.
 *
 * Pause and take-over are only meaningful if they stop the agent, so the agent asks this before
 * every step and gets a refusal that names the reason. A person holding control means exactly that:
 * the agent waits.
 */
export function agentMayAct(session: {
  status: string;
  controlHolder: string;
  expiresAt: Date | string;
}): { ok: true } | { ok: false; reason: string } {
  if (isTerminal(session.status)) {
    return { ok: false, reason: "session_ended" };
  }
  if (new Date(session.expiresAt).getTime() < Date.now()) {
    return { ok: false, reason: "session_expired" };
  }
  if (session.controlHolder !== "agent") {
    return { ok: false, reason: "human_has_control" };
  }
  if (session.status === "paused") {
    return { ok: false, reason: "session_paused" };
  }
  if (!["ready", "running"].includes(session.status)) {
    return { ok: false, reason: `session_${session.status}` };
  }
  return { ok: true };
}

export async function createSession(input: {
  organizationId: string;
  ownerId: string;
  projectId?: string | null;
  taskId?: string | null;
  startUrl?: string | null;
  ttlMinutes?: number;
}) {
  if (!isUuid(input.organizationId) || !isUuid(input.ownerId)) {
    throw new BrowserControlError("session_actor_required");
  }
  const [member] = await db
    .select({ userId: organizationMember.userId })
    .from(organizationMember)
    .where(
      and(
        eq(organizationMember.organizationId, input.organizationId),
        eq(organizationMember.userId, input.ownerId)
      )
    )
    .limit(1);
  if (!member) {
    throw new BrowserControlError("session_actor_not_authorized");
  }
  if (input.taskId) {
    const [task] = await db
      .select({ id: agentTask.id })
      .from(agentTask)
      .where(
        and(
          eq(agentTask.id, input.taskId),
          eq(agentTask.organizationId, input.organizationId),
          eq(agentTask.actorUserId, input.ownerId)
        )
      )
      .limit(1);
    if (!task) {
      throw new BrowserControlError("session_task_not_authorized");
    }
  }
  const ttl = Math.min(Math.max(input.ttlMinutes ?? 30, 5), 180);
  const [row] = await db
    .insert(schemaBrowserSession)
    .values({
      organizationId: input.organizationId,
      ownerId: input.ownerId,
      projectId: input.projectId ?? null,
      taskId: input.taskId ?? null,
      startUrl: input.startUrl ?? null,
      status: "created",
      expiresAt: new Date(Date.now() + ttl * 60_000),
    })
    .returning();
  return row;
}

export async function getSession(
  organizationId: string,
  sessionId: string,
  ownerId: string
) {
  const [row] = await db
    .select()
    .from(schemaBrowserSession)
    .where(
      and(
        eq(schemaBrowserSession.id, sessionId),
        browserOwnerPredicate(organizationId, ownerId)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function sessionTarget(
  organizationId: string,
  sessionId: string,
  ownerId: string
) {
  const [event] = await db
    .select({ detail: schemaBrowserEvent.detail })
    .from(schemaBrowserEvent)
    .where(
      and(
        eq(schemaBrowserEvent.organizationId, organizationId),
        eq(schemaBrowserEvent.sessionId, sessionId),
        ownedBrowserSessionReference(
          schemaBrowserEvent.sessionId,
          organizationId,
          ownerId
        ),
        inArray(schemaBrowserEvent.kind, [
          "session_started",
          "session_recovered",
          "navigation_refused",
        ])
      )
    )
    .orderBy(desc(schemaBrowserEvent.seq))
    .limit(1);
  const binding = (event?.detail as { targetBinding?: unknown } | undefined)
    ?.targetBinding;
  return typeof binding === "string" ? binding : null;
}

export async function listSessions(
  organizationId: string,
  ownerId: string,
  limit = 20
) {
  return db
    .select()
    .from(schemaBrowserSession)
    .where(browserOwnerPredicate(organizationId, ownerId))
    .orderBy(desc(schemaBrowserSession.createdAt))
    .limit(Math.min(Math.max(limit, 1), 50));
}

export async function appendEvent(input: {
  organizationId: string;
  ownerId: string;
  sessionId: string;
  kind: string;
  actor?: "agent" | "human" | "system";
  detail?: Record<string, unknown>;
}) {
  await lockSession(input.organizationId, input.sessionId, input.ownerId);
  const [next] = await db
    .select({
      seq: sql<number>`coalesce(max(${schemaBrowserEvent.seq}), 0) + 1`,
    })
    .from(schemaBrowserEvent)
    .where(
      and(
        eq(schemaBrowserEvent.sessionId, input.sessionId),
        eq(schemaBrowserEvent.organizationId, input.organizationId)
      )
    );
  const [row] = await db
    .insert(schemaBrowserEvent)
    .values({
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      seq: Number(next?.seq ?? 1),
      kind: input.kind.slice(0, 32),
      actor: input.actor ?? "agent",
      detail: input.detail ?? {},
    })
    .returning();
  return row;
}

export async function listEvents(
  organizationId: string,
  sessionId: string,
  ownerId: string,
  limit = 100
) {
  return db
    .select()
    .from(schemaBrowserEvent)
    .where(
      and(
        eq(schemaBrowserEvent.sessionId, sessionId),
        ownedBrowserSessionReference(
          schemaBrowserEvent.sessionId,
          organizationId,
          ownerId
        ),
        eq(schemaBrowserEvent.organizationId, organizationId)
      )
    )
    .orderBy(asc(schemaBrowserEvent.seq))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export async function recordEvidence(input: {
  organizationId: string;
  ownerId: string;
  sessionId: string;
  label: string;
  url: string | null;
  title: string | null;
  path: string;
  bytes: number;
}) {
  await lockSession(input.organizationId, input.sessionId, input.ownerId);
  const [row] = await db
    .insert(schemaBrowserEvidence)
    .values({
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      label: input.label.slice(0, 120),
      url: input.url,
      title: input.title,
      path: input.path,
      bytes: input.bytes,
    })
    .returning();
  return row;
}

export async function listEvidence(
  organizationId: string,
  sessionId: string,
  ownerId: string,
  limit = 30
) {
  return db
    .select()
    .from(schemaBrowserEvidence)
    .where(
      and(
        eq(schemaBrowserEvidence.sessionId, sessionId),
        ownedBrowserSessionReference(
          schemaBrowserEvidence.sessionId,
          organizationId,
          ownerId
        ),
        eq(schemaBrowserEvidence.organizationId, organizationId)
      )
    )
    .orderBy(desc(schemaBrowserEvidence.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}

async function update(
  organizationId: string,
  sessionId: string,
  ownerId: string,
  patch: Record<string, unknown>,
  expectedStatus?: string
) {
  const [row] = await db
    .update(schemaBrowserSession)
    .set({ ...patch, lastSeenAt: new Date() })
    .where(
      and(
        eq(schemaBrowserSession.id, sessionId),
        browserOwnerPredicate(organizationId, ownerId),
        expectedStatus
          ? eq(schemaBrowserSession.status, expectedStatus)
          : undefined
      )
    )
    .returning();
  if (!row && expectedStatus) {
    throw new BrowserControlError("session_changed");
  }
  return row ?? null;
}

/**
 * Apply a control action. Authorization, expiry and the state machine are checked here, so a route
 * handler cannot grant a transition the session does not allow.
 */
export async function controlSession(input: {
  caller: Caller;
  sessionId: string;
  action: ControlAction;
  runDb?: BrowserDbPhase;
}): Promise<{
  session: typeof schemaBrowserSession.$inferSelect;
  events: string[];
}> {
  const runDb = input.runDb ?? currentDbPhase;
  const session = await runDb(() =>
    getSession(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    )
  );
  if (!session) {
    throw new BrowserControlError("session_not_found");
  }
  if (!canControl(session, input.caller)) {
    throw new BrowserControlError("not_session_owner");
  }

  const status = session.status as SessionStatus;
  if (isTerminal(status)) {
    throw new BrowserControlError("session_ended");
  }
  if (
    new Date(session.expiresAt).getTime() < Date.now() &&
    input.action !== "stop"
  ) {
    await expireSession(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      runDb
    );
    throw new BrowserControlError("session_expired");
  }

  const target = nextStatus(status, input.action);
  if (!target) {
    throw new BrowserControlError(`cannot_${input.action}_from_${status}`);
  }

  const events: string[] = [input.action];

  if (input.action === "start") {
    // Commit the claim before opening Chromium. A concurrent request must
    // lose the transition before it can allocate a second browser.
    await runDb(() =>
      update(
        input.caller.organizationId,
        input.sessionId,
        input.caller.userId,
        { status: "starting" },
        status
      )
    );
    const opened = await browserRuntime().open(
      input.sessionId,
      input.caller.organizationId
    );
    if (!("ok" in opened) || opened.ok !== true) {
      await runDb(async () => {
        await update(
          input.caller.organizationId,
          input.sessionId,
          input.caller.userId,
          {
            status: "failed",
            // Keep the engine's own words next to the code so the panel and the operator see a reason
            // rather than a bare "unavailable".
            lastError:
              "code" in opened
                ? `${opened.code}: ${opened.message ?? ""}`.trim()
                : "launch_failed",
          },
          "starting"
        );
        await appendEvent({
          ownerId: input.caller.userId,
          organizationId: input.caller.organizationId,
          sessionId: input.sessionId,
          kind: "session_failed",
          actor: "system",
          detail: { reason: "code" in opened ? opened.code : "launch_failed" },
        });
      });
      throw new BrowserControlError("runtime_unavailable");
    }
    let url: string | null = session.startUrl;
    let title: string | null = null;
    if (session.startUrl) {
      const navigated = await browserRuntime().navigate(
        input.sessionId,
        input.caller.organizationId,
        session.startUrl
      );
      if (!("ok" in navigated) || navigated.ok !== true) {
        const code = "code" in navigated ? navigated.code : "navigation_failed";
        const closed = await browserRuntime().close(input.sessionId);
        await runDb(async () => {
          await update(
            input.caller.organizationId,
            input.sessionId,
            input.caller.userId,
            {
              status: closed ? "failed" : "stopping",
              lastError: closed ? code : "termination_unconfirmed",
            },
            "starting"
          );
          await appendEvent({
            ownerId: input.caller.userId,
            organizationId: input.caller.organizationId,
            sessionId: input.sessionId,
            kind: "navigation_refused",
            actor: "system",
            detail: {
              reason: code,
              targetBinding: closed ? undefined : opened.targetBinding,
            },
          });
        });
        throw new BrowserControlError(
          code.startsWith("url_refused")
            ? "start_url_refused"
            : "navigation_failed"
        );
      }
      url = navigated.url;
      title = navigated.title;
      events.push("navigated");
    }
    const started = await runDb(async () => {
      const row = await update(
        input.caller.organizationId,
        input.sessionId,
        input.caller.userId,
        {
          status: target,
          startedAt: new Date(),
          currentUrl: url,
          currentTitle: title,
          lastError: null,
        },
        "starting"
      );
      await appendEvent({
        ownerId: input.caller.userId,
        organizationId: input.caller.organizationId,
        sessionId: input.sessionId,
        kind: "session_started",
        actor: "human",
        detail: { url, targetBinding: opened.targetBinding },
      });
      return row;
    }).catch(async (error) => {
      // Failed settlement cannot leave an unattached tab accepting commands.
      const closed = await browserRuntime().close(input.sessionId);
      await runDb(() =>
        update(
          input.caller.organizationId,
          input.sessionId,
          input.caller.userId,
          closed
            ? { status }
            : { status: "stopping", lastError: "termination_unconfirmed" },
          "starting"
        )
      ).catch(() => undefined);
      throw error;
    });
    return { session: started ?? session, events };
  }

  if (input.action === "stop") {
    const { confirmed, stopped } = await terminateSession(
      session,
      "stopped",
      runDb
    );
    if (!confirmed) {
      throw new BrowserControlError("termination_unconfirmed");
    }
    return { session: stopped ?? session, events };
  }

  const patch: Record<string, unknown> = { status: target };
  if (input.action === "take_over") {
    patch.controlHolder = "human";
  }
  if (input.action === "return_control") {
    patch.controlHolder = "agent";
  }

  const KIND: Record<ControlAction, string> = {
    start: "session_started",
    pause: "session_paused",
    resume: "session_resumed",
    take_over: "session_taken_over",
    return_control: "control_returned",
    stop: "session_stopped",
  };
  const updated = await runDb(async () => {
    await lockSession(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    );
    await assertIdle(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    );
    const row = await update(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      patch,
      status
    );
    await appendEvent({
      ownerId: input.caller.userId,
      organizationId: input.caller.organizationId,
      sessionId: input.sessionId,
      kind: KIND[input.action],
      actor: "human",
    });
    return row;
  });
  return { session: updated ?? session, events };
}

export type InputCommand =
  | { kind: "click"; x: number; y: number }
  | { kind: "type"; text: string; submit?: boolean }
  | { kind: "key"; key: string }
  | { kind: "viewport"; mode: "phone" | "desktop" }
  | { kind: "scroll"; deltaY: number }
  | { kind: "navigate"; url: string };

/**
 * A person driving the live page.
 *
 * Take-over is only real if it lets someone touch the page, so this path exists, and it is guarded by
 * the control holder: if the agent holds control, a human input is refused rather than interleaved
 * with the agent's own steps. Every command is recorded on the timeline with who did it.
 */
export async function applyInput(input: {
  caller: Caller;
  sessionId: string;
  generation: string;
  command: InputCommand;
}): Promise<{
  session: typeof schemaBrowserSession.$inferSelect;
  executed: string;
}> {
  const session = await getSession(
    input.caller.organizationId,
    input.sessionId,
    input.caller.userId
  );
  if (!session) {
    throw new BrowserControlError("session_not_found");
  }
  if (!canControl(session, input.caller)) {
    throw new BrowserControlError("not_session_owner");
  }
  if (isTerminal(session.status)) {
    throw new BrowserControlError("session_ended");
  }
  if (new Date(session.expiresAt).getTime() < Date.now()) {
    throw new BrowserControlError("session_expired");
  }
  if (session.controlHolder !== "human" || session.status !== "taken_over") {
    throw new BrowserControlError("agent_has_control");
  }
  // The browser may be alive in another process; adopt it before declaring the session dead.
  const resumed = await ensureLiveBrowser({
    sessionId: input.sessionId,
    organizationId: input.caller.organizationId,
    lookupBinding: () =>
      sessionTarget(
        input.caller.organizationId,
        input.sessionId,
        input.caller.userId
      ),
  });
  if (resumed.ok === false) {
    throw new BrowserControlError(resumed.code);
  }
  // Reattach may have taken seconds. Lock and re-authorize after it,
  // then serialize the actual command with return_control and recovery.
  return currentDbPhase(async () => {
    const current = await lockSession(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    );
    const generation = await sessionTarget(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    );
    if (
      !generation ||
      generation !== input.generation ||
      !canControl(current, input.caller) ||
      current.status !== "taken_over" ||
      current.controlHolder !== "human" ||
      new Date(current.expiresAt).getTime() <= Date.now() ||
      !browserRuntime().has(
        input.sessionId,
        input.caller.organizationId,
        generation
      )
    ) {
      throw new BrowserControlError("session_changed");
    }
    const health = browserRuntime().health(
      input.sessionId,
      input.caller.organizationId
    );
    if (!health.live) {
      throw new BrowserControlError(health.crashed ?? "session_not_running");
    }

    const runtime = browserRuntime();
    let url = current.currentUrl ?? "";
    let title = current.currentTitle ?? "";

    if (input.command.kind === "click") {
      const result = await runtime.clickPoint(
        input.sessionId,
        input.caller.organizationId,
        input.command
      );
      if (result.ok === false) {
        throw new BrowserControlError(result.code);
      }
      url = result.url;
    } else if (input.command.kind === "type") {
      const result = await runtime.typeKeys(
        input.sessionId,
        input.caller.organizationId,
        input.command.text,
        {
          submit: input.command.submit,
        }
      );
      if (result.ok === false) {
        throw new BrowserControlError(result.code);
      }
      url = result.url;
    } else if (input.command.kind === "scroll") {
      const result = await runtime.scroll(
        input.sessionId,
        input.caller.organizationId,
        input.command.deltaY
      );
      if (result.ok === false) {
        throw new BrowserControlError(result.code);
      }
    } else if (input.command.kind === "viewport") {
      const result = await runtime.viewport(
        input.sessionId,
        input.caller.organizationId,
        input.command.mode
      );
      if (!result.ok) {
        throw new BrowserControlError(result.code);
      }
    } else if (input.command.kind === "key") {
      throw new BrowserControlError("unsupported_key");
    } else {
      const result = await runtime.navigate(
        input.sessionId,
        input.caller.organizationId,
        input.command.url
      );
      if (result.ok === false) {
        throw new BrowserControlError(result.code);
      }
      url = result.url;
      title = result.title;
    }

    const updated = await update(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      {
        currentUrl: url,
        currentTitle: title,
      },
      "taken_over"
    );
    await appendEvent({
      ownerId: input.caller.userId,
      organizationId: input.caller.organizationId,
      sessionId: input.sessionId,
      kind: `human_${input.command.kind}`,
      actor: "human",
      // Never the typed text: a person may be typing a password.
      detail:
        input.command.kind === "type"
          ? {
              characters: input.command.text.length,
              submit: Boolean(input.command.submit),
            }
          : input.command.kind === "click"
            ? { x: input.command.x, y: input.command.y }
            : input.command.kind === "navigate"
              ? { url }
              : {},
    });
    return { session: updated ?? session, executed: input.command.kind };
  });
}

/** Sessions that claim to be alive but have no live browser, and crashes Chromium already reported. */
export async function findBroken(
  organizationId: string,
  ownerId: string
): Promise<Array<{ id: string; status: string; reason: string }>> {
  const active = await db
    .select()
    .from(schemaBrowserSession)
    .where(
      and(
        browserOwnerPredicate(organizationId, ownerId),
        sql`${schemaBrowserSession.status} IN ('ready','running','paused','taken_over','starting')`
      )
    )
    .limit(20);
  const broken: Array<{ id: string; status: string; reason: string }> = [];
  for (const row of active) {
    const health = browserRuntime().health(row.id, organizationId);
    if (!health.live) {
      broken.push({
        id: row.id,
        status: row.status,
        reason: health.crashed ?? "browser_missing",
      });
    }
  }
  return broken;
}

/**
 * Recover a session whose browser died.
 *
 * Recovery is a new browser attached to the same row, navigated back to the last known URL, so the
 * record stays one session. It is guarded by a conditional update on the expected status, so two
 * simultaneous retries cannot both launch a browser and run the customer's steps twice.
 */
export async function recoverSession(input: {
  caller: Caller;
  sessionId: string;
}): Promise<{
  session: typeof schemaBrowserSession.$inferSelect;
  navigatedTo: string | null;
}> {
  const session = await getSession(
    input.caller.organizationId,
    input.sessionId,
    input.caller.userId
  );
  if (!session) {
    throw new BrowserControlError("session_not_found");
  }
  if (!canControl(session, input.caller)) {
    throw new BrowserControlError("not_session_owner");
  }
  if (isTerminal(session.status)) {
    throw new BrowserControlError("session_ended");
  }
  if (new Date(session.expiresAt).getTime() < Date.now()) {
    throw new BrowserControlError("session_expired");
  }

  const expected = session.status;
  if (
    !["ready", "running", "paused", "taken_over", "failed"].includes(expected)
  ) {
    throw new BrowserControlError(`cannot_recover_from_${expected}`);
  }

  // Claim the transition first: whoever sets 'starting' from the expected status owns the recovery.
  const claimed = await currentDbPhase(async () => {
    await lockSession(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    );
    await assertIdle(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId
    );
    const [row] = await db
      .update(schemaBrowserSession)
      .set({ status: "starting", lastSeenAt: new Date() })
      .where(
        and(
          eq(schemaBrowserSession.id, input.sessionId),
          browserOwnerPredicate(
            input.caller.organizationId,
            input.caller.userId
          ),
          eq(schemaBrowserSession.status, expected)
        )
      )
      .returning();
    return row;
  });
  if (!claimed) {
    throw new BrowserControlError("recovery_in_progress");
  }

  const previous = await sessionTarget(
    input.caller.organizationId,
    input.sessionId,
    input.caller.userId
  );
  const prior = await ensureLiveBrowser({
    sessionId: input.sessionId,
    organizationId: input.caller.organizationId,
    lookupBinding: () =>
      sessionTarget(
        input.caller.organizationId,
        input.sessionId,
        input.caller.userId
      ),
  });
  if (
    !prior.ok ||
    !previous ||
    !(await browserRuntime().close(input.sessionId))
  ) {
    await update(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      { status: "stopping", lastError: "termination_unconfirmed" },
      "starting"
    );
    throw new BrowserControlError("termination_unconfirmed");
  }
  const opened = await browserRuntime().open(
    input.sessionId,
    input.caller.organizationId,
    true
  );
  if (
    opened.ok &&
    (!opened.targetBinding ||
      opened.targetBinding === previous ||
      !browserRuntime().has(
        input.sessionId,
        input.caller.organizationId,
        opened.targetBinding
      ))
  ) {
    await update(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      { status: "stopping", lastError: "termination_unconfirmed" },
      "starting"
    );
    throw new BrowserControlError("termination_unconfirmed");
  }
  if (opened.ok === false) {
    await update(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      {
        status: "failed",
        lastError: opened.code,
      }
    );
    await appendEvent({
      ownerId: input.caller.userId,
      organizationId: input.caller.organizationId,
      sessionId: input.sessionId,
      kind: "recovery_failed",
      actor: "system",
      detail: { reason: opened.code },
    });
    throw new BrowserControlError("recovery_failed");
  }

  let navigatedTo: string | null = null;
  if (claimed.currentUrl) {
    const navigated = await browserRuntime().navigate(
      input.sessionId,
      input.caller.organizationId,
      claimed.currentUrl
    );
    if (navigated.ok === false) {
      const closed = await browserRuntime().close(input.sessionId);
      await update(
        input.caller.organizationId,
        input.sessionId,
        input.caller.userId,
        {
          status: closed ? "failed" : "stopping",
          lastError: closed ? navigated.code : "termination_unconfirmed",
        },
        "starting"
      );
      await appendEvent({
        ownerId: input.caller.userId,
        organizationId: input.caller.organizationId,
        sessionId: input.sessionId,
        kind: "navigation_refused",
        actor: "system",
        detail: { targetBinding: closed ? undefined : opened.targetBinding },
      });
      throw new BrowserControlError("recovery_navigation_failed");
    }
    navigatedTo = navigated.url;
  }

  return currentDbPhase(async () => {
    const recovered = await update(
      input.caller.organizationId,
      input.sessionId,
      input.caller.userId,
      {
        status:
          claimed.controlHolder === "human" || expected === "paused"
            ? "paused"
            : "ready",
        controlHolder: "agent",
        lastError: null,
        lastSeenAt: new Date(),
      },
      "starting"
    );
    await appendEvent({
      ownerId: input.caller.userId,
      organizationId: input.caller.organizationId,
      sessionId: input.sessionId,
      kind: "session_recovered",
      actor: "human",
      detail: {
        from: expected,
        navigatedTo,
        targetBinding: opened.targetBinding,
      },
    });
    return { session: recovered ?? claimed, navigatedTo };
  });
}

/** Mark a session failed when its browser is gone, so the row never claims to be alive. */
export async function markBroken(
  organizationId: string,
  sessionId: string,
  ownerId: string,
  reason: string
) {
  const updated = await update(organizationId, sessionId, ownerId, {
    status: "failed",
    lastError: reason,
  });
  await appendEvent({
    ownerId,
    organizationId,
    sessionId,
    kind: "browser_terminated",
    actor: "system",
    detail: { reason },
  });
  return updated;
}

async function terminateSession(
  session: typeof schemaBrowserSession.$inferSelect,
  endState: "expired" | "stopped",
  runDb: BrowserDbPhase
) {
  const { organizationId, id: sessionId, ownerId, status } = session;
  // Revoke admission before attempting any remote cleanup. A failed
  // connection is not proof that Chromium actually terminated.
  await runDb(() =>
    update(
      organizationId,
      sessionId,
      ownerId,
      {
        status: "stopping",
        controlHolder: "agent",
        lastError: "termination_unconfirmed",
      },
      status
    )
  );
  const confirmed = await (async () => {
    if (
      status === "created" &&
      !session.startedAt &&
      !browserRuntime().has(sessionId, organizationId)
    ) {
      return true;
    }
    const attached = await ensureLiveBrowser({
      sessionId,
      organizationId,
      lookupBinding: () =>
        runDb(() => sessionTarget(organizationId, sessionId, ownerId)),
    });
    return attached.ok && (await browserRuntime().close(sessionId)) === true;
  })().catch(() => false);
  const stopped = await runDb(async () => {
    const row = await update(
      organizationId,
      sessionId,
      ownerId,
      confirmed
        ? { status: endState, endedAt: new Date(), lastError: null }
        : { status: "stopping", lastError: "termination_unconfirmed" },
      "stopping"
    );
    await appendEvent({
      ownerId,
      organizationId,
      sessionId,
      kind: confirmed
        ? endState === "expired"
          ? "session_expired"
          : "session_stopped"
        : "cleanup_pending",
      actor: endState === "expired" ? "system" : "human",
    });
    return row;
  });
  return { confirmed, stopped };
}

export async function expireSession(
  organizationId: string,
  sessionId: string,
  ownerId: string,
  runDb: BrowserDbPhase = currentDbPhase
) {
  const session = await runDb(() =>
    getSession(organizationId, sessionId, ownerId)
  );
  if (!session) {
    throw new BrowserControlError("session_not_found");
  }
  if (
    isTerminal(session.status) ||
    new Date(session.expiresAt).getTime() > Date.now()
  ) {
    return session;
  }
  return (await terminateSession(session, "expired", runDb)).stopped;
}

/** Sweep sessions whose time is up. Called by the worker tick and by the console load. */
export async function expireDueSessions(
  organizationId: string,
  ownerId: string
): Promise<number> {
  const due = await db
    .select({ id: schemaBrowserSession.id })
    .from(schemaBrowserSession)
    .where(
      and(
        browserOwnerPredicate(organizationId, ownerId),
        lt(schemaBrowserSession.expiresAt, new Date()),
        sql`${schemaBrowserSession.status} NOT IN ('stopped','expired','failed')`,
        sql`(${schemaBrowserSession.status} <> 'stopping' OR ${schemaBrowserSession.lastSeenAt} < now() - interval '30 seconds')`
      )
    )
    .orderBy(asc(schemaBrowserSession.lastSeenAt))
    .limit(20);
  let expired = 0;
  for (const row of due) {
    try {
      if (
        (await expireSession(organizationId, row.id, ownerId))?.status ===
        "expired"
      ) {
        expired++;
      }
    } catch (error) {
      if (
        !(
          error instanceof BrowserControlError &&
          ["session_changed", "session_not_found"].includes(error.code)
        )
      ) {
        throw error;
      }
    }
  }
  return expired;
}
