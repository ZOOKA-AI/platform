import "server-only";

import { createHash, randomBytes } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notLike,
  or,
  sql,
} from "drizzle-orm";
import { agentAllowsTool } from "@/lib/agents/tool-policy";
import { db as sharedDb } from "@/lib/db/queries";
import {
  agentApproval,
  agentDecision,
  agentDeployment,
  agentExecution,
  agentIdentity,
  agentTask,
  organizationMember,
} from "@/lib/db/schema";
import { serviceConnectionAvailable, serviceDb } from "@/lib/db/service-client";
import { isUuid, tenantScopeEnabled } from "@/lib/db/tenant";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import type { Cursor } from "./pagination";
import { encodeCursor } from "./pagination";
import { type SkillSnapshot, skillSnapshotSchema } from "./skill-snapshot";
import {
  releaseUnusedTaskAgentUsage,
  validTaskUsageReservation,
  withTaskUsageLock,
} from "./task-admission";
import {
  taskRecordViewerPredicate,
  taskViewerPredicate,
  WORKSPACE_ONLY_TASKS,
} from "./task-visibility";

/**
 * The handle every function below uses.
 *
 * Reads resolve against the transaction published for the current request, so a
 * Commander call made inside a tenant transaction is subject to that tenant's
 * policies. With nothing published it is the shared connection, unchanged.
 */
const db = new Proxy({} as typeof sharedDb, {
  get(_target, property) {
    const active = commanderActiveDb() as Record<PropertyKey, unknown> | null;

    // Read lazily: touching the shared connection is what an escape looks like,
    // so it must happen only if something actually uses it.
    const source =
      active ?? (sharedDb as unknown as Record<PropertyKey, unknown>);
    const value = Reflect.get(source, property, source);

    // Bind to the real handle. A transaction method called through the proxy
    // gets the proxy as `this`, loses its session, and returns nothing at all,
    // which is how the first atomic-decision attempt silently produced no row.
    return typeof value === "function" ? value.bind(source) : value;
  },
}) as typeof sharedDb;

const AGENT_PERMISSION_FIELDS = {
  updateWithoutApproval: sql<boolean>`coalesce((to_jsonb(${agentIdentity})->>'updateWithoutApproval')::boolean, true)`,
  deleteWithoutApproval: sql<boolean>`coalesce((to_jsonb(${agentIdentity})->>'deleteWithoutApproval')::boolean, false)`,
  sendMessagesWithoutApproval: sql<boolean>`coalesce((to_jsonb(${agentIdentity})->>'sendMessagesWithoutApproval')::boolean, false)`,
};

/**
 * ZOOKA AGENT COMMAND CENTER — shared coordination state for every agent.
 *
 * Design rules that keep this safe to expose:
 * - each agent gets its own key; only `sha256(key)` is ever stored, and the
 *   plaintext is returned exactly once at registration;
 * - every write requires an active identity with the needed scope;
 * - task claiming is a single conditional UPDATE, so two agents can never
 *   win the same task;
 * - nothing here stores conversation content or user secrets.
 */

export const AGENT_SCOPES = [
  "task:read",
  "task:claim",
  "task:report",
  "decision:write",
  "approval:request",
  "deployment:write",
  "heartbeat",
] as const;

export type AgentScope = (typeof AGENT_SCOPES)[number];

/**
 * What an agent gets when nobody chose its scopes: enough to read, claim and
 * report tasks and to send a heartbeat. Writing decisions, requesting approvals
 * and recording deployments must be granted explicitly (least privilege). This
 * used to default to every scope, which is how agents ended up with
 * deployment:write without anyone deciding it.
 */
export const DEFAULT_AGENT_SCOPES: AgentScope[] = [
  "task:read",
  "task:claim",
  "task:report",
  "heartbeat",
];

const LIVENESS_WINDOW_MINUTES = 10;

function hashKey(key: string) {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function generateAgentKey() {
  return `zk_${randomBytes(32).toString("base64url")}`;
}

export interface AgentIdentity {
  id: string;
  organizationId: string;
  slug: string;
  displayName: string;
  role: string;
  scopes: string[];
  updateWithoutApproval: boolean;
  deleteWithoutApproval: boolean;
  sendMessagesWithoutApproval: boolean;
  environment: string;
  status: string;
  lastSeenAt: Date | null;
  /**
   * The tool assignment, exactly as stored.
   *
   * `null` is a real value (legacy identity, unrestricted). It must be selected: omitting it made every
   * authenticated agent look policy-free, and the policy check read that absence as "allow everything".
   */
  allowedTools: string[] | null;
}

/** Resolves a bearer key to an active identity, or null. */
export async function authenticateAgent(
  request: Request
): Promise<AgentIdentity | null> {
  const header = request.headers.get("authorization") ?? "";
  const key = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : (request.headers.get("x-agent-key")?.trim() ?? "");
  if (!key) {
    return null;
  }

  const [row] = await db
    .select({
      id: agentIdentity.id,
      organizationId: agentIdentity.organizationId,
      slug: agentIdentity.slug,
      displayName: agentIdentity.displayName,
      role: agentIdentity.role,
      scopes: agentIdentity.scopes,
      ...AGENT_PERMISSION_FIELDS,
      environment: agentIdentity.environment,
      status: agentIdentity.status,
      lastSeenAt: agentIdentity.lastSeenAt,
      allowedTools: agentIdentity.allowedTools,
    })
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.keyHash, hashKey(key)),
        eq(agentIdentity.status, "active")
      )
    )
    .limit(1);

  return row ?? null;
}

export function hasScope(agent: AgentIdentity, scope: AgentScope) {
  return Array.isArray(agent.scopes) && agent.scopes.includes(scope);
}

export interface RegisterInput {
  organizationId: string;
  slug: string;
  displayName: string;
  role: string;
  scopes?: string[];
  environment?: "production" | "preview" | "development";
}

/** Creates an identity and returns its key exactly once. */
export async function registerAgent(input: RegisterInput) {
  const key = generateAgentKey();
  const scopes = (input.scopes ?? [...DEFAULT_AGENT_SCOPES]).filter((scope) =>
    (AGENT_SCOPES as readonly string[]).includes(scope)
  );

  const [row] = await db
    .insert(agentIdentity)
    .values({
      organizationId: input.organizationId,
      slug: input.slug
        .toLowerCase()
        .replace(/[^a-z0-9-_]/g, "-")
        .slice(0, 64),
      displayName: input.displayName.slice(0, 120),
      role: input.role.slice(0, 64),
      keyHash: hashKey(key),
      scopes: scopes.length > 0 ? scopes : [...DEFAULT_AGENT_SCOPES],
      environment: input.environment ?? "production",
      // An agent starts with no tools. NULL means "never configured" and keeps the legacy
      // unrestricted behaviour only for identities that predate tool assignment; a new agent
      // must be given a tool deliberately rather than inheriting every one.
      allowedTools: [],
    })
    .returning({
      id: agentIdentity.id,
      organizationId: agentIdentity.organizationId,
      slug: agentIdentity.slug,
      displayName: agentIdentity.displayName,
      role: agentIdentity.role,
      scopes: agentIdentity.scopes,
      ...AGENT_PERMISSION_FIELDS,
      environment: agentIdentity.environment,
      status: agentIdentity.status,
      lastSeenAt: agentIdentity.lastSeenAt,
    });

  return { agent: row as AgentIdentity, key };
}

/**
 * A new key for an agent that already exists.
 *
 * The key is shown once, at creation, and never again. That is right for storage and wrong for
 * operations: a key that is not copied is lost, and until now the only recovery was to register
 * a second identity, which splits one agent's history across two rows. Rotating replaces the
 * hash in place, so the agent keeps its tasks, its evidence and its configuration, and the old
 * key stops authenticating the moment this returns.
 */
export async function rotateAgentKey(input: {
  organizationId: string;
  agentId: string;
}) {
  const key = generateAgentKey();
  const [row] = await db
    .update(agentIdentity)
    .set({ keyHash: hashKey(key) })
    .where(
      and(
        eq(agentIdentity.id, input.agentId),
        eq(agentIdentity.organizationId, input.organizationId)
      )
    )
    .returning({
      id: agentIdentity.id,
      slug: agentIdentity.slug,
      displayName: agentIdentity.displayName,
    });
  if (!row) {
    return null;
  }
  return { agent: row, key };
}

export async function listAgents(organizationId: string) {
  return db
    .select({
      id: agentIdentity.id,
      organizationId: agentIdentity.organizationId,
      slug: agentIdentity.slug,
      displayName: agentIdentity.displayName,
      role: agentIdentity.role,
      scopes: agentIdentity.scopes,
      ...AGENT_PERMISSION_FIELDS,
      environment: agentIdentity.environment,
      status: agentIdentity.status,
      // The console reads its own state from this list. Without the assignment here the
      // editor always opened as "legacy, all tools" and the card could never show what an
      // agent actually holds, so a saved restriction looked like it had been lost.
      allowedTools: agentIdentity.allowedTools,
      modelProvider: agentIdentity.modelProvider,
      modelId: agentIdentity.modelId,
      instructions: agentIdentity.instructions,
      lastSeenAt: agentIdentity.lastSeenAt,
      createdAt: agentIdentity.createdAt,
    })
    .from(agentIdentity)
    .where(eq(agentIdentity.organizationId, organizationId))
    .orderBy(desc(agentIdentity.createdAt));
}

/**
 * Applies an already-validated configuration change, scoped to the workspace.
 *
 * The `organizationId` predicate is part of the UPDATE rather than a check performed
 * beforehand: one statement cannot be raced by a request arriving between read and write.
 */
export async function updateAgentConfig(input: {
  organizationId: string;
  agentId: string;
  patch: {
    displayName?: string;
    status?: string;
    scopes?: string[];
    updateWithoutApproval?: boolean;
    deleteWithoutApproval?: boolean;
    sendMessagesWithoutApproval?: boolean;
    environment?: string;
    modelProvider?: string | null;
    modelId?: string | null;
    allowedTools?: string[] | null;
    instructions?: string | null;
  };
}) {
  // Every field the parser validated is written here. Model selection used to be accepted by
  // parseAgentPatch and dropped by this function, so a customer could choose a model, see no
  // error, and have the old value persisted.
  const [row] = await db
    .update(agentIdentity)
    .set({
      ...(input.patch.displayName === undefined
        ? {}
        : { displayName: input.patch.displayName }),
      ...(input.patch.status === undefined
        ? {}
        : { status: input.patch.status }),
      ...(input.patch.scopes === undefined
        ? {}
        : { scopes: input.patch.scopes }),
      ...(input.patch.updateWithoutApproval === undefined
        ? {}
        : { updateWithoutApproval: input.patch.updateWithoutApproval }),
      ...(input.patch.deleteWithoutApproval === undefined
        ? {}
        : { deleteWithoutApproval: input.patch.deleteWithoutApproval }),
      ...(input.patch.sendMessagesWithoutApproval === undefined
        ? {}
        : {
            sendMessagesWithoutApproval:
              input.patch.sendMessagesWithoutApproval,
          }),
      ...(input.patch.environment === undefined
        ? {}
        : { environment: input.patch.environment }),
      ...(input.patch.modelProvider === undefined
        ? {}
        : { modelProvider: input.patch.modelProvider }),
      ...(input.patch.modelId === undefined
        ? {}
        : { modelId: input.patch.modelId }),
      ...(input.patch.allowedTools === undefined
        ? {}
        : { allowedTools: input.patch.allowedTools }),
      ...(input.patch.instructions === undefined
        ? {}
        : { instructions: input.patch.instructions }),
    })
    .where(
      and(
        eq(agentIdentity.id, input.agentId),
        eq(agentIdentity.organizationId, input.organizationId)
      )
    )
    .returning({
      id: agentIdentity.id,
      slug: agentIdentity.slug,
      displayName: agentIdentity.displayName,
      role: agentIdentity.role,
      scopes: agentIdentity.scopes,
      ...AGENT_PERMISSION_FIELDS,
      environment: agentIdentity.environment,
      status: agentIdentity.status,
      modelProvider: agentIdentity.modelProvider,
      modelId: agentIdentity.modelId,
      allowedTools: agentIdentity.allowedTools,
      instructions: agentIdentity.instructions,
    });

  return row ?? null;
}

/** How many other agents in this workspace can still execute work. */
export async function countOtherActiveAgents(input: {
  organizationId: string;
  agentId: string;
}) {
  const rows = await db
    .select({ id: agentIdentity.id })
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.organizationId, input.organizationId),
        eq(agentIdentity.status, "active"),
        ne(agentIdentity.id, input.agentId),
        // The internal inspector cannot execute ordinary work, so it does not count as
        // the workspace's remaining way to run tasks.
        notLike(agentIdentity.slug, `${INSPECTOR_SLUG_PREFIX}%`)
      )
    );
  return rows.length;
}

/** Whether this agent is the workspace's internal inspector. */
export async function isInspectorAgent(input: {
  organizationId: string;
  agentId: string;
}) {
  const [row] = await db
    .select({ slug: agentIdentity.slug })
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.id, input.agentId),
        eq(agentIdentity.organizationId, input.organizationId)
      )
    )
    .limit(1);
  return Boolean(row?.slug.startsWith(INSPECTOR_SLUG_PREFIX));
}

export async function heartbeat(agent: AgentIdentity) {
  const at = new Date();
  const [updated] = await db
    .update(agentIdentity)
    .set({ lastSeenAt: at })
    .where(
      and(
        eq(agentIdentity.id, agent.id),
        eq(agentIdentity.organizationId, agent.organizationId),
        eq(agentIdentity.status, "active")
      )
    )
    .returning({ id: agentIdentity.id });
  return updated ? { ok: true, agent: agent.slug, at: at.toISOString() } : null;
}

export async function commandCenterStatus(
  organizationId: string,
  viewerUserId?: string | null
) {
  const since = new Date(Date.now() - LIVENESS_WINDOW_MINUTES * 60_000);

  const [agents] = await db
    .select({
      total: sql<number>`count(*)::int`,
      live: sql<number>`count(*) filter (where ${agentIdentity.lastSeenAt} >= ${since})::int`,
    })
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.status, "active"),
        eq(agentIdentity.organizationId, organizationId)
      )
    );

  const taskCounts = await db
    .select({
      status: agentTask.status,
      count: sql<number>`count(*)::int`,
    })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.organizationId, organizationId),
        taskViewerPredicate(viewerUserId)
      )
    )
    .groupBy(agentTask.status);

  const [approvals] = await db
    .select({ pending: sql<number>`count(*)::int` })
    .from(agentApproval)
    .where(
      and(
        eq(agentApproval.status, "pending"),
        eq(agentApproval.organizationId, organizationId),
        taskRecordViewerPredicate(agentApproval.taskId, viewerUserId)
      )
    );

  const [deployments] = await db
    .select({
      last: sql<string | null>`max(${agentDeployment.createdAt})::text`,
    })
    .from(agentDeployment)
    .where(eq(agentDeployment.organizationId, organizationId));

  return {
    livenessWindowMinutes: LIVENESS_WINDOW_MINUTES,
    agents: agents ?? { total: 0, live: 0 },
    tasks: Object.fromEntries(taskCounts.map((row) => [row.status, row.count])),
    pendingApprovals: approvals?.pending ?? 0,
    lastDeploymentAt: deployments?.last ?? null,
  };
}

export interface CreateTaskInput {
  organizationId: string;
  title: string;
  instruction: string;
  ownerAgentId?: string | null;
  priority?: "low" | "normal" | "high" | "critical";
  dependencies?: string[];
  environment?: string;
  approvalRequired?: boolean;
  rollbackPlan?: string | null;
  createdBy?: string;
  /** Full authenticated user from a server session, never model/client task input. */
  actorUserId?: string | null;
  /** Server-origin Chat Agent reservation; never an accepted task/model field. */
  agentUsageReservationId?: string | null;
  /** Which project the work belongs to, when it belongs to one. */
  projectId?: string | null;
  /** What the worker needs to run this: the tool id and its inputs, as the catalog declared them. */
  payload?: Record<string, unknown> | null;
}

function taskValues(input: CreateTaskInput) {
  return {
    organizationId: input.organizationId,
    title: input.title.slice(0, 200),
    instruction: input.instruction.slice(0, 8000),
    ownerAgentId: input.ownerAgentId ?? null,
    priority: input.priority ?? "normal",
    dependencies: input.dependencies ?? [],
    environment: input.environment ?? "production",
    approvalRequired: input.approvalRequired ?? false,
    rollbackPlan: input.rollbackPlan ?? null,
    projectId: input.projectId ?? null,
    payload: input.payload ?? null,
    createdBy: input.createdBy ?? "owner",
    actorUserId: input.actorUserId ?? null,
    agentUsageReservationId: input.agentUsageReservationId ?? null,
  };
}

export async function createTask(input: CreateTaskInput) {
  if (input.actorUserId != null && !isUuid(input.actorUserId)) {
    throw new Error("invalid_task_actor");
  }
  const insert = async (tx: Pick<typeof db, "insert">) => {
    const [row] = await tx
      .insert(agentTask)
      .values(taskValues(input))
      .returning();
    return row;
  };
  const { actorUserId, agentUsageReservationId } = input;
  if (!agentUsageReservationId) {
    return insert(db);
  }
  if (!actorUserId) {
    throw new Error("task_actor_required");
  }
  return db.transaction(async (tx) => {
    if (
      !(await validTaskUsageReservation(tx, {
        organizationId: input.organizationId,
        userId: actorUserId,
        reservationId: agentUsageReservationId,
      }))
    ) {
      throw new Error("task_admission_invalid");
    }
    return insert(tx);
  });
}

/**
 * One task, by id, scoped to the organisation.
 *
 * Deliberately returns null for another tenant's task rather than an error, so a
 * caller cannot use the difference to learn that the row exists elsewhere.
 */
/**
 * The agent identity that a workspace's tasks are executed by, read through the
 * tenant handle. The scheduler runs cross-tenant selection but must not read a
 * workspace's rows on the shared connection.
 */
const AGENT_FOR_SCHEDULER = {
  id: agentIdentity.id,
  organizationId: agentIdentity.organizationId,
  // The scheduler runs tools without an HTTP request, so it needs the policy here or it has none.
  allowedTools: agentIdentity.allowedTools,
  ...AGENT_PERMISSION_FIELDS,
};

/**
 * The oldest active agent of the workspace. Unordered and unfiltered, this used to
 * return whichever row the planner met first, which could be a disabled agent.
 */
export async function firstAgentIdentity(organizationId: string) {
  const [row] = await db
    .select(AGENT_FOR_SCHEDULER)
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.organizationId, organizationId),
        eq(agentIdentity.status, "active"),
        // The internal inspector runs only tasks assigned to it by an owner or admin command.
        notLike(agentIdentity.slug, `${INSPECTOR_SLUG_PREFIX}%`)
      )
    )
    .orderBy(agentIdentity.createdAt)
    .limit(1);
  return row ?? null;
}

/** Slug prefix of the per-workspace internal inspection agent. */
export const INSPECTOR_SLUG_PREFIX = "zooka-inspector-";
/** The only tool the internal inspector may run: read-only, in-workspace, no external calls, no credits. */
export const INSPECTOR_TOOL = "workspace_readiness_inspect";

/** One deterministic slug per workspace, so the inspector is provisioned at most once. */
export function inspectorSlug(organizationId: string) {
  const digest = createHash("sha256")
    .update(organizationId)
    .digest("hex")
    .slice(0, 40);
  return `${INSPECTOR_SLUG_PREFIX}${digest}`;
}

export type InspectorAgent =
  | { ok: true; agentId: string; created: boolean }
  | { ok: false; reason: "inspector_disabled" | "inspector_tool_removed" };

/**
 * The full platform audit runs as its own internal agent, separate from the inspector, so the
 * inspector keeps its single tool. Its slug shares the inspector prefix on purpose: every rule
 * that keeps internal agents out of ordinary work (scheduler fallback, tool-aware selection,
 * last-active-agent guard, retry ownership) already matches that prefix.
 */
export const AUDIT_AGENT_SLUG_PREFIX = `${INSPECTOR_SLUG_PREFIX}full-`;
/** Exactly the tools of the platform-audit skill plus skill_run. All read-only. */
export const AUDIT_AGENT_TOOLS = [
  "skill_run",
  "workspace_readiness_inspect",
  "vercel_deployment_inspect",
  "github_repo_inspect",
  "connector_status",
] as const;

export function auditAgentSlug(organizationId: string) {
  const digest = createHash("sha256")
    .update(organizationId)
    .digest("hex")
    .slice(0, 40);
  return `${AUDIT_AGENT_SLUG_PREFIX}${digest}`;
}

type InternalAgent =
  | { ok: true; agentId: string; created: boolean }
  | { ok: false; reason: "disabled" | "tool_removed" };

/**
 * Creates an internal agent once, active, with exactly `tools`. If the owner later disables it
 * or removes a tool, that choice stands: this never reactivates it, never restores its tools,
 * and never changes any other agent.
 */
async function ensureInternalAgent(
  organizationId: string,
  spec: {
    slug: string;
    displayName: string;
    role: string;
    tools: readonly string[];
    instructions: string;
  }
): Promise<InternalAgent> {
  const fields = {
    id: agentIdentity.id,
    status: agentIdentity.status,
    allowedTools: agentIdentity.allowedTools,
  };
  const read = () =>
    db
      .select(fields)
      .from(agentIdentity)
      .where(
        and(
          eq(agentIdentity.slug, spec.slug),
          eq(agentIdentity.organizationId, organizationId)
        )
      )
      .limit(1);

  let [row] = await read();
  let created = false;
  if (!row) {
    const inserted = await db
      .insert(agentIdentity)
      .values({
        organizationId,
        slug: spec.slug,
        displayName: spec.displayName,
        role: spec.role,
        // The key is never shown or stored anywhere: this identity cannot be used from outside.
        keyHash: hashKey(generateAgentKey()),
        scopes: ["task:read", "task:claim", "task:report"],
        updateWithoutApproval: false,
        deleteWithoutApproval: false,
        sendMessagesWithoutApproval: false,
        allowedTools: [...spec.tools],
        instructions: spec.instructions,
      })
      .onConflictDoNothing({ target: agentIdentity.slug })
      .returning(fields);
    created = inserted.length > 0;
    [row] = created ? inserted : await read();
  }
  if (!row || row.status !== "active") {
    return { ok: false, reason: "disabled" };
  }
  if (!spec.tools.every((tool) => agentAllowsTool(row, tool))) {
    return { ok: false, reason: "tool_removed" };
  }
  return { ok: true, agentId: row.id, created };
}

/**
 * The workspace's internal inspection agent, created on first use.
 *
 * It is created once, active, and assigned only the readiness tool. If the owner later
 * disables it or removes the tool, that choice stands: this never reactivates it or
 * restores its tools, and it never changes any other agent.
 */
export async function ensureInspectorAgent(
  organizationId: string
): Promise<InspectorAgent> {
  const result = await ensureInternalAgent(organizationId, {
    slug: inspectorSlug(organizationId),
    displayName: "وكيل الفحص الداخلي",
    role: "inspector",
    tools: Array.of(INSPECTOR_TOOL),
    instructions:
      "Internal read-only readiness inspection of this workspace. Runs only when an owner or admin asks. No external services, no credits.",
  });
  if (result.ok) {
    return result;
  }
  return {
    ok: false,
    reason:
      result.reason === "disabled"
        ? "inspector_disabled"
        : "inspector_tool_removed",
  };
}

export type AuditAgent =
  | { ok: true; agentId: string; created: boolean }
  | { ok: false; reason: "audit_agent_disabled" | "audit_agent_tool_removed" };

/**
 * The workspace's full platform audit agent, created on first use with exactly
 * AUDIT_AGENT_TOOLS. Read and report only: no writes, deploys, merges or spend.
 */
export async function ensureAuditAgent(
  organizationId: string
): Promise<AuditAgent> {
  const result = await ensureInternalAgent(organizationId, {
    slug: auditAgentSlug(organizationId),
    displayName: "وكيل فحص المنصة الشامل",
    role: "inspector",
    tools: AUDIT_AGENT_TOOLS,
    instructions:
      "Internal read-only full platform audit of this workspace (readiness, deployment, repository, connectors). Runs only when an owner or admin asks. Reads and reports only: no writes, deploys, merges or spend.",
  });
  if (result.ok) {
    return result;
  }
  return {
    ok: false,
    reason:
      result.reason === "disabled"
        ? "audit_agent_disabled"
        : "audit_agent_tool_removed",
  };
}

/**
 * Closes a task whose immediate run was refused for a reason that waiting cannot fix,
 * so the task list and the console tell the same story. Only a task that never started
 * (still pending) is touched. Returns the task's status afterwards.
 */
export async function settleRefusedTask(input: {
  organizationId: string;
  taskId: string;
  reason: string;
  viewerUserId?: string | null;
}): Promise<string | null> {
  return withTaskUsageLock(input.organizationId, async () => {
    const [failed] = await db
      .update(agentTask)
      .set({
        status: "failed",
        evidence: JSON.stringify({
          immediateRun: "refused",
          reason: input.reason,
        }),
        reportedAt: new Date(),
      })
      .where(
        and(
          eq(agentTask.id, input.taskId),
          eq(agentTask.organizationId, input.organizationId),
          eq(agentTask.status, "pending"),
          taskViewerPredicate(input.viewerUserId)
        )
      )
      .returning();
    if (failed) {
      await releaseUnusedTaskAgentUsage(failed);
    }
    const task = await getTask({
      organizationId: input.organizationId,
      taskId: input.taskId,
      viewerUserId: input.viewerUserId,
    });
    return task?.status ?? null;
  });
}

/**
 * The oldest active agent of the workspace that is assigned `tool`.
 *
 * An unassigned task used to run as the oldest active agent whatever its tools, so a
 * workspace whose first agent lacked the tool was refused with "tool_not_assigned" even
 * when another active agent had it. This picks an agent that is already allowed to run
 * the tool; it never widens any agent's permissions.
 */
export async function firstAgentIdentityWithTool(
  organizationId: string,
  tool: string
) {
  const rows = await db
    .select(AGENT_FOR_SCHEDULER)
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.organizationId, organizationId),
        eq(agentIdentity.status, "active"),
        notLike(agentIdentity.slug, `${INSPECTOR_SLUG_PREFIX}%`),
        // Filter on the tool before the limit, so an eligible agent is found however many
        // ineligible ones were created before it. Mirrors agentAllowsTool: NULL is the legacy
        // unrestricted policy, an array must name the tool.
        sql`(${agentIdentity.allowedTools} is null
             or json_typeof(${agentIdentity.allowedTools}) = 'null'
             or (json_typeof(${agentIdentity.allowedTools}) = 'array'
                 and ${agentIdentity.allowedTools}::jsonb ? ${tool}))`
      )
    )
    .orderBy(agentIdentity.createdAt)
    .limit(50);
  // Second gate: the same rule as the worker applies, in code.
  return rows.find((row) => agentAllowsTool(row, tool)) ?? null;
}

/**
 * The agent a task runs as: the one it was assigned to, if that agent is still active
 * in the same workspace; with no assignment, the oldest active agent. An assigned agent
 * that is missing or disabled yields null, so the task is refused rather than quietly
 * executed by someone else with different tools.
 */
export async function agentIdentityForTask(
  organizationId: string,
  ownerAgentId: string | null
) {
  if (!ownerAgentId) {
    return firstAgentIdentity(organizationId);
  }
  const [row] = await db
    .select(AGENT_FOR_SCHEDULER)
    .from(agentIdentity)
    .where(
      and(
        eq(agentIdentity.id, ownerAgentId),
        eq(agentIdentity.organizationId, organizationId),
        eq(agentIdentity.status, "active")
      )
    )
    .limit(1);
  return row ?? null;
}

/** Re-check the creator's current role before any personal account is used. */
export async function taskActorCanExecute(
  organizationId: string,
  userId: string,
  tool?: string
): Promise<boolean> {
  if (!isUuid(userId)) {
    return false;
  }
  const [member] = await db
    .select({ role: organizationMember.role })
    .from(organizationMember)
    .where(
      and(
        eq(organizationMember.organizationId, organizationId),
        eq(organizationMember.userId, userId)
      )
    )
    .limit(1);
  // Explicit named vault probes retain their management-only policy. Ordinary
  // personal connector reads use the member's own account without widening roles.
  return tool === "github_repo_probe" || tool === "browser_task_run"
    ? member?.role === "owner" || member?.role === "admin"
    : member?.role === "owner" ||
        member?.role === "admin" ||
        member?.role === "member";
}

/** Personal account only. Neither legacy workspace store is consulted. */
export async function getWorkspaceConnection(
  organizationId: string,
  providerId: string,
  userId: string
): Promise<{
  encryptedTokens: string;
  tokenExpiresAt: Date | null;
  source: string;
  status: string;
} | null> {
  if (!isUuid(userId)) {
    return null;
  }
  const rows = (await db.execute(sql`
    select encrypted_tokens, expires_at, source, status
    from personal_integration_connection
    where organization_id = ${organizationId} and user_id = ${userId}
      and provider_id = ${providerId} and revoked_at is null and status <> 'revoked'
    limit 1
  `)) as unknown as Array<{
    encrypted_tokens: string;
    expires_at: Date | string | null;
    source: string;
    status: string;
  }>;
  const row = rows[0];
  if (!row?.encrypted_tokens) {
    return null;
  }
  return {
    encryptedTokens: row.encrypted_tokens,
    tokenExpiresAt: row.expires_at ? new Date(row.expires_at) : null,
    source: row.source,
    status: row.status,
  };
}

/** Kept for internal callers that explicitly require an OAuth connection. */
export async function getWorkspaceOAuthConnection(
  organizationId: string,
  provider: string,
  userId: string
): Promise<{ encryptedTokens: string; tokenExpiresAt: Date | null } | null> {
  const row = await getWorkspaceConnection(organizationId, provider, userId);
  return row?.source === "oauth" ? row : null;
}

/* ------------------------------------------------------------------ */
/* Execution attempts                                                   */
/* ------------------------------------------------------------------ */

/**
 * Opens an attempt before any tool runs.
 *
 * The partial unique index on (taskId) where status = 'running' is what makes
 * duplicate execution impossible: a second worker's insert fails with 23505 and
 * this returns `duplicate_execution` instead of pretending nothing happened.
 */
export async function startExecution(input: {
  organizationId: string;
  taskId: string;
  agentId: string;
  tool: string;
  attempt: number;
  leaseDurationMs?: number | null;
  idempotencyKey?: string | null;
}) {
  // Check first: once a statement fails inside the tenant transaction the whole
  // transaction is aborted, so a failed insert cannot be recovered from quietly.
  // The partial unique index stays as the backstop for a genuine race.
  const [running] = await db
    .select({ id: agentExecution.id })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, input.organizationId),
        eq(agentExecution.taskId, input.taskId),
        eq(agentExecution.status, "running")
      )
    )
    .limit(1);
  if (running) {
    return { ok: false as const, error: "duplicate_execution" as const };
  }

  try {
    const [row] = await db
      .insert(agentExecution)
      .values({
        organizationId: input.organizationId,
        taskId: input.taskId,
        agentId: input.agentId,
        tool: input.tool,
        attempt: input.attempt,
        status: "running",
        leaseExpiresAt:
          input.leaseDurationMs == null
            ? null
            : sql`clock_timestamp() + ${input.leaseDurationMs} * interval '1 millisecond'`,
        heartbeatAt: sql`clock_timestamp()`,
        idempotencyKey: input.idempotencyKey ?? null,
      })
      .returning();
    return { ok: true as const, execution: row };
  } catch (error) {
    // Drizzle wraps driver errors, so the SQLSTATE may sit on the cause.
    const shaped = error as {
      code?: string;
      message?: string;
      cause?: { code?: string; cause?: { code?: string } };
    };
    const code = shaped.code ?? shaped.cause?.code ?? shaped.cause?.cause?.code;
    const message = shaped.message ?? "";
    if (code === "23505" || /duplicate key value/i.test(message)) {
      return { ok: false as const, error: "duplicate_execution" as const };
    }
    throw error;
  }
}

/** Closes an attempt. Runs once per attempt; later calls change nothing. */
export async function finishExecution(input: {
  organizationId: string;
  executionId: string;
  status: "succeeded" | "failed" | "timed_out" | "cancelled" | "rejected";
  durationMs: number;
  resultSummary?: string | null;
  evidenceRef?: string | null;
  error?: string | null;
}) {
  return db.transaction(async (tx) => {
    // The lease check must happen after a possible row-lock wait.
    const [locked] = await tx
      .select({ id: agentExecution.id })
      .from(agentExecution)
      .where(
        and(
          eq(agentExecution.id, input.executionId),
          eq(agentExecution.organizationId, input.organizationId),
          eq(agentExecution.status, "running")
        )
      )
      .for("update")
      .limit(1);
    if (!locked) {
      return null;
    }
    const [row] = await tx
      .update(agentExecution)
      .set({
        status: input.status,
        finishedAt: new Date(),
        durationMs: input.durationMs,
        resultSummary: input.resultSummary?.slice(0, 8000) ?? null,
        evidenceRef: input.evidenceRef?.slice(0, 512) ?? null,
        error: input.error?.slice(0, 2000) ?? null,
        // A closed attempt holds no lease: nothing may think it is still alive.
        leaseExpiresAt: null,
      })
      .where(
        and(
          eq(agentExecution.id, input.executionId),
          eq(agentExecution.organizationId, input.organizationId),
          eq(agentExecution.status, "running"),
          // The closer must still own the attempt. A worker whose lease expired has
          // been declared dead by recovery, and its late answer must not overwrite the
          // outcome that recovery already recorded.
          or(
            isNull(agentExecution.leaseExpiresAt),
            gt(agentExecution.leaseExpiresAt, sql`clock_timestamp()`)
          )
        )
      )
      .returning();
    return row ?? null;
  });
}

/**
 * Attempts that ended because their worker died (the lease ran out and recovery closed them).
 * Those are infrastructure failures, not the tool failing, so a few of them do not use up the
 * tool's own attempt budget.
 */
export async function countCrashRecoveries(
  organizationId: string,
  taskId: string
) {
  const rows = await db
    .select({ id: agentExecution.id })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.taskId, taskId),
        eq(agentExecution.status, "timed_out"),
        eq(agentExecution.error, "lease_expired")
      )
    );
  return rows.length;
}

export async function countExecutions(organizationId: string, taskId: string) {
  const rows = await db
    .select({ id: agentExecution.id })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.taskId, taskId)
      )
    );
  return rows.length;
}

export async function latestExecution(organizationId: string, taskId: string) {
  const [row] = await db
    .select()
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.organizationId, organizationId),
        eq(agentExecution.taskId, taskId)
      )
    )
    .orderBy(desc(agentExecution.startedAt))
    .limit(1);
  return row ?? null;
}

export async function getTask(input: {
  organizationId: string;
  taskId: string;
  viewerUserId?: string | null;
}) {
  const [row] = await db
    .select()
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        taskViewerPredicate(input.viewerUserId)
      )
    )
    .limit(1);
  return row ?? null;
}

/**
 * Authenticated dispatch bootstrap only. The service handle reads identity
 * metadata, never task contents, evidence, or credentials. Full reads re-enter
 * the persisted actor's tenant scope and revalidate current membership.
 */
type TaskDispatchMetadata = Pick<
  typeof agentTask.$inferSelect,
  "id" | "organizationId" | "actorUserId" | "ownerAgentId"
>;

export async function getTaskDispatchMetadata(input: {
  organizationId: string;
  taskId: string;
  agentId?: string;
}): Promise<TaskDispatchMetadata | null> {
  if (tenantScopeEnabled() && !serviceConnectionAvailable()) {
    throw new Error("task_dispatch_context_unavailable");
  }
  const source = tenantScopeEnabled() ? serviceDb() : db;
  const [row] = await source
    .select({
      id: agentTask.id,
      organizationId: agentTask.organizationId,
      actorUserId: agentTask.actorUserId,
      ownerAgentId: agentTask.ownerAgentId,
    })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        input.agentId
          ? or(
              isNull(agentTask.ownerAgentId),
              eq(agentTask.ownerAgentId, input.agentId)
            )
          : undefined
      )
    )
    .limit(1);
  return row ?? null;
}

/** Eligible identity-only queue selection; claimTask remains the single winner. */
export async function nextTaskDispatchMetadata(input: {
  organizationId: string;
  agentId: string;
}): Promise<TaskDispatchMetadata | null> {
  if (tenantScopeEnabled() && !serviceConnectionAvailable()) {
    throw new Error("task_dispatch_context_unavailable");
  }
  const source = tenantScopeEnabled() ? serviceDb() : db;
  const [row] = await source
    .select({
      id: agentTask.id,
      organizationId: agentTask.organizationId,
      actorUserId: agentTask.actorUserId,
      ownerAgentId: agentTask.ownerAgentId,
    })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.organizationId, input.organizationId),
        eq(agentTask.status, "pending"),
        or(
          isNull(agentTask.ownerAgentId),
          eq(agentTask.ownerAgentId, input.agentId)
        ),
        or(isNotNull(agentTask.actorUserId), taskViewerPredicate(null))
      )
    )
    .orderBy(agentTask.createdAt, agentTask.id)
    .limit(1);
  return row ?? null;
}

/** Only the worker polls FIFO. The task list remains newest first. */
export function workerCandidates(
  agent: AgentIdentity,
  tool: string,
  requestedId?: string
) {
  if (tenantScopeEnabled() && !serviceConnectionAvailable()) {
    throw new Error("task_dispatch_context_unavailable");
  }
  // The authenticated agent has a workspace, not the owner's session. The
  // dispatch reader returns identifiers only, before work takes actor scope.
  const source = tenantScopeEnabled() ? serviceDb() : db;
  return source
    .select({ id: agentTask.id, actorUserId: agentTask.actorUserId })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.organizationId, agent.organizationId),
        eq(agentTask.environment, agent.environment),
        eq(agentTask.status, "pending"),
        or(
          isNull(agentTask.ownerAgentId),
          eq(agentTask.ownerAgentId, agent.id)
        ),
        requestedId ? eq(agentTask.id, requestedId) : undefined,
        // A caller can supply the tool for an explicitly named legacy task.
        requestedId
          ? sql`(${agentTask.payload}->>'tool' is null or ${agentTask.payload}->>'tool' = ${tool})`
          : sql`${agentTask.payload}->>'tool' = ${tool}`,
        sql`not exists (select 1 from "AgentExecution" e
        where e."organizationId" = ${agent.organizationId} and e."taskId" = ${agentTask.id}
          and e.status = 'running')`,
        // Without a row, claimTask must get a chance to create the first manual
        // request under lock. Once requested, only the latest approval can pass.
        sql`coalesce((select a.status is not distinct from 'approved' from "AgentApproval" a
        where a."organizationId" = ${agent.organizationId} and a."taskId" = ${agentTask.id}
        order by a."createdAt" desc, a.id desc limit 1), true)`
      )
    )
    .orderBy(asc(agentTask.createdAt), asc(agentTask.id))
    .limit(1);
}

export async function listTasks(options: {
  organizationId: string;
  viewerUserId?: string | null;
  status?: string;
  ownerAgentId?: string;
  limit?: number;
  available?: boolean;
}) {
  const filters: (ReturnType<typeof eq> | undefined)[] = [
    eq(agentTask.organizationId, options.organizationId),
    taskViewerPredicate(options.viewerUserId),
  ];
  if (options.status) {
    filters.push(eq(agentTask.status, options.status));
  }
  if (options.ownerAgentId) {
    filters.push(eq(agentTask.ownerAgentId, options.ownerAgentId));
  }
  if (options.available) {
    filters.push(eq(agentTask.status, "pending"));
    filters.push(
      or(isNull(agentTask.ownerAgentId), eq(agentTask.status, "pending"))
    );
  }

  return db
    .select()
    .from(agentTask)
    .where(and(...filters))
    .orderBy(desc(agentTask.createdAt))
    .limit(Math.min(options.limit ?? 50, 200));
}

/**
 * Atomic claim. The WHERE clause includes the current status and an unowned
 * (or self-owned) row, so exactly one caller can transition pending -> claimed.
 */
interface ClaimTaskOptions {
  ensureManualApproval?: boolean;
  viewerUserId?: string | null;
}

function claimTaskOptions(
  value: ClaimTaskOptions | string | null = {}
): ClaimTaskOptions {
  if (value && typeof value === "object") {
    return value;
  }
  return { viewerUserId: value };
}

export async function claimTask(
  agent: AgentIdentity,
  taskId: string,
  options: ClaimTaskOptions | string | null = {}
) {
  const resolved = claimTaskOptions(options);
  return withTaskUsageLock(agent.organizationId, () =>
    claimTaskLocked(agent, taskId, resolved)
  );
}

async function claimTaskLocked(
  agent: AgentIdentity,
  taskId: string,
  options: ClaimTaskOptions = {}
) {
  const viewerUserId = options.viewerUserId;
  const [target] = await db
    .select({
      approvalRequired: agentTask.approvalRequired,
      ownerAgentId: agentTask.ownerAgentId,
      status: agentTask.status,
    })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, taskId),
        eq(agentTask.organizationId, agent.organizationId),
        taskViewerPredicate(viewerUserId)
      )
    )
    .for("update")
    .limit(1);

  if (!target) {
    return { ok: false as const, error: "task_not_found" };
  }
  // An independent approval request may exist even on a task that was
  // originally created without an approval requirement.
  const state = await approvalState(taskId, agent.organizationId);
  if (state !== "approved" && (target.approvalRequired || state !== null)) {
    // A manually gated task can arrive without an approval row. The admitted
    // worker holds its row lock through commit. Create one visible request, so
    // the next pass skips it and work behind it can progress even at limit 1.
    if (
      options.ensureManualApproval &&
      commanderActiveDb() &&
      state === null &&
      target.status === "pending" &&
      (!target.ownerAgentId || target.ownerAgentId === agent.id)
    ) {
      await requestApproval(agent, {
        organizationId: agent.organizationId,
        taskId,
        reason:
          "This task was queued with an explicit requirement for owner approval.",
      });
    }
    return {
      ok: false as const,
      error: state === "rejected" ? "approval_rejected" : "approval_required",
    };
  }

  const claimed = await db
    .update(agentTask)
    .set({
      status: "in_progress",
      ownerAgentId: agent.id,
      claimedAt: new Date(),
    })
    .where(
      and(
        eq(agentTask.id, taskId),
        eq(agentTask.organizationId, agent.organizationId),
        eq(agentTask.approvalRequired, target.approvalRequired),
        eq(agentTask.status, "pending"),
        taskViewerPredicate(viewerUserId),
        or(isNull(agentTask.ownerAgentId), eq(agentTask.ownerAgentId, agent.id))
      )
    )
    .returning();

  if (claimed.length === 0) {
    const [current] = await db
      .select({
        status: agentTask.status,
        ownerAgentId: agentTask.ownerAgentId,
        title: agentTask.title,
        approvalRequired: agentTask.approvalRequired,
      })
      .from(agentTask)
      .where(
        and(
          eq(agentTask.id, taskId),
          eq(agentTask.organizationId, agent.organizationId)
        )
      )
      .limit(1);

    if (!current) {
      return { ok: false as const, error: "task_not_found" };
    }
    if (current.approvalRequired) {
      const state = await approvalState(taskId, agent.organizationId);
      if (state !== "approved") {
        return {
          ok: false as const,
          error:
            state === "rejected" ? "approval_rejected" : "approval_required",
        };
      }
    }
    return {
      ok: false as const,
      error: "task_already_claimed",
      status: current.status,
      ownerAgentId: current.ownerAgentId,
    };
  }

  return { ok: true as const, task: claimed[0] };
}

/**
 * A task that needs approval cannot be worked on until that approval exists and
 * is approved, and cannot be completed after it was rejected. Both checks read
 * the same organisation, so another tenant's approval can never unlock a task.
 */
export async function latestApprovalStatus(
  taskId: string,
  organizationId: string
) {
  return approvalState(taskId, organizationId);
}

async function approvalState(taskId: string, organizationId: string) {
  const rows = await db
    .select({ status: agentApproval.status })
    .from(agentApproval)
    .where(
      and(
        eq(agentApproval.taskId, taskId),
        eq(agentApproval.organizationId, organizationId)
      )
    )
    .orderBy(desc(agentApproval.createdAt), desc(agentApproval.id))
    .limit(1);

  return rows[0]?.status ?? null;
}

export interface ReportInput {
  taskId: string;
  viewerUserId?: string | null;
  status: "completed" | "failed" | "blocked";
  evidence: string;
}

export async function reportTask(agent: AgentIdentity, input: ReportInput) {
  return reportTaskInternal(agent, input, input.evidence.slice(0, 8000));
}

/** Worker-only snapshot: structured, bounded, and not routed through user-supplied reports. */
export async function reportLoadedSkill(
  agent: AgentIdentity,
  input: { taskId: string } & SkillSnapshot
) {
  const snapshot = skillSnapshotSchema.safeParse(input);
  if (!snapshot.success) {
    throw new Error("invalid_skill_snapshot");
  }
  const evidence = JSON.stringify({
    tool: "load_skill",
    summary:
      "skills" in snapshot.data
        ? "Loaded ordered workspace skill instructions."
        : "Loaded workspace skill instructions.",
    result: snapshot.data,
  });
  return reportTaskInternal(
    agent,
    { taskId: input.taskId, status: "completed", evidence },
    evidence
  );
}

async function reportTaskInternal(
  agent: AgentIdentity,
  input: ReportInput,
  evidence: string
) {
  const [target] = await db
    .select({ approvalRequired: agentTask.approvalRequired })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, agent.organizationId),
        taskViewerPredicate(input.viewerUserId)
      )
    )
    .limit(1);

  if (!target) {
    return null;
  }
  if (target.approvalRequired && input.status === "completed") {
    const state = await approvalState(input.taskId, agent.organizationId);
    if (state !== "approved") {
      return null;
    }
  }

  // A report may only settle work that is still open. Without this guard a
  // cancelled task could be flipped back to "completed" by the agent that was
  // executing it when the owner cancelled, and a finished result could be
  // overwritten afterwards, which breaks the audit trail.
  const [row] = await db
    .update(agentTask)
    .set({
      status: input.status,
      evidence,
      reportedAt: new Date(),
    })
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.ownerAgentId, agent.id),
        eq(agentTask.organizationId, agent.organizationId),
        taskViewerPredicate(input.viewerUserId),
        inArray(agentTask.status, ["in_progress", "pending", "failed"])
      )
    )
    .returning();

  if (row || input.status === "failed") {
    return row ?? null;
  }

  // A disconnected reporter may resend an already committed result. Return
  // the stored report to its executor without rewriting terminal evidence.
  const [recorded] = await db
    .select()
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.ownerAgentId, agent.id),
        eq(agentTask.organizationId, agent.organizationId),
        taskViewerPredicate(input.viewerUserId),
        eq(agentTask.status, input.status),
        eq(agentTask.evidence, evidence)
      )
    )
    .limit(1);

  return recorded ?? null;
}

class WorkerSettlementRejected extends Error {}

/** Complete the exact live execution and its task in one transaction. */
export async function settleWorkerSuccess(
  agent: AgentIdentity,
  input: {
    taskId: string;
    executionId: string;
    durationMs: number;
    tool: string;
    summary: string;
    evidence: unknown;
  }
) {
  try {
    return await db.transaction((tx) =>
      runWithCommanderDb(tx, async () => {
        // Lock the execution first, matching recovery's execution -> task order.
        const [attempt] = await db
          .select({ id: agentExecution.id })
          .from(agentExecution)
          .where(
            and(
              eq(agentExecution.id, input.executionId),
              eq(agentExecution.taskId, input.taskId),
              eq(agentExecution.agentId, agent.id),
              eq(agentExecution.organizationId, agent.organizationId),
              eq(agentExecution.status, "running"),
              gt(agentExecution.leaseExpiresAt, sql`clock_timestamp()`)
            )
          )
          .for("update")
          .limit(1);
        if (!attempt) {
          throw new WorkerSettlementRejected();
        }
        const [task] = await db
          .select({ id: agentTask.id })
          .from(agentTask)
          .where(
            and(
              eq(agentTask.id, input.taskId),
              eq(agentTask.organizationId, agent.organizationId),
              eq(agentTask.ownerAgentId, agent.id),
              eq(agentTask.status, "in_progress")
            )
          )
          .for("update")
          .limit(1);
        if (!task) {
          throw new WorkerSettlementRejected();
        }
        const reported =
          input.tool === "load_skill"
            ? await reportLoadedSkill(agent, {
                taskId: input.taskId,
                ...(input.evidence as SkillSnapshot),
              })
            : await reportTask(agent, {
                taskId: input.taskId,
                status: "completed",
                evidence: JSON.stringify({
                  tool: input.tool,
                  summary: input.summary,
                  result: input.evidence,
                }).slice(0, 8000),
              });
        if (!reported) {
          throw new WorkerSettlementRejected();
        }
        const finished = await finishExecution({
          organizationId: agent.organizationId,
          executionId: input.executionId,
          status: "succeeded",
          durationMs: input.durationMs,
          resultSummary: input.summary,
          evidenceRef: `execution:${input.executionId}`,
        });
        if (!finished) {
          throw new WorkerSettlementRejected();
        }
        return true;
      })
    );
  } catch (error) {
    if (error instanceof WorkerSettlementRejected) {
      return false;
    }
    throw error;
  }
}

/** Close a failed or timed-out attempt and its task atomically. */
export async function settleWorkerFailure(
  agent: AgentIdentity,
  input: {
    taskId: string;
    executionId: string;
    durationMs: number;
    status: "failed" | "timed_out";
    error: string;
    summary?: string;
    evidence: string;
  }
) {
  try {
    return await db.transaction((tx) =>
      runWithCommanderDb(tx, async () => {
        // Close first to take the execution lock before the task lock, as recovery does.
        const finished = await finishExecution({
          organizationId: agent.organizationId,
          executionId: input.executionId,
          status: input.status,
          durationMs: input.durationMs,
          resultSummary: input.summary,
          error: input.error,
        });
        if (
          !finished ||
          finished.taskId !== input.taskId ||
          finished.agentId !== agent.id
        ) {
          throw new WorkerSettlementRejected();
        }
        const [task] = await db
          .select({ id: agentTask.id })
          .from(agentTask)
          .where(
            and(
              eq(agentTask.id, input.taskId),
              eq(agentTask.organizationId, agent.organizationId),
              eq(agentTask.ownerAgentId, agent.id),
              eq(agentTask.status, "in_progress")
            )
          )
          .for("update")
          .limit(1);
        if (!task) {
          throw new WorkerSettlementRejected();
        }
        const reported = await reportTask(agent, {
          taskId: input.taskId,
          status: "failed",
          evidence: input.evidence,
        });
        if (!reported) {
          throw new WorkerSettlementRejected();
        }
        return true;
      })
    );
  } catch (error) {
    if (error instanceof WorkerSettlementRejected) {
      return false;
    }
    throw error;
  }
}

export async function listDecisions(
  organizationId: string,
  limit = 50,
  viewerUserId?: string | null
) {
  return db
    .select()
    .from(agentDecision)
    .where(
      and(
        eq(agentDecision.organizationId, organizationId),
        taskRecordViewerPredicate(agentDecision.taskId, viewerUserId)
      )
    )
    .orderBy(desc(agentDecision.createdAt))
    .limit(Math.min(limit, 200));
}

export async function recordDecision(
  agent: AgentIdentity | null,
  input: {
    organizationId: string;
    title: string;
    body: string;
    state?: string;
    taskId?: string | null;
  }
) {
  const [row] = await db
    .insert(agentDecision)
    .values({
      organizationId: input.organizationId,
      agentId: agent?.id ?? null,
      title: input.title.slice(0, 200),
      body: input.body.slice(0, 8000),
      state: input.state ?? "PROPOSED",
      taskId: input.taskId ?? null,
    })
    .returning();
  return row;
}

export async function requestApproval(
  agent: AgentIdentity,
  input: { organizationId: string; taskId?: string | null; reason: string }
) {
  const [row] = await db
    .insert(agentApproval)
    .values({
      organizationId: input.organizationId,
      taskId: input.taskId ?? null,
      requestedBy: agent.id,
      reason: input.reason.slice(0, 4000),
    })
    .returning();
  return row;
}

function approvalPayloadHash(payload: Record<string, unknown> | undefined) {
  const sortKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(sortKeys);
    }
    if (value !== null && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, sortKeys(record[key])])
      );
    }
    return value;
  };
  const serialized = JSON.stringify(sortKeys(payload ?? {})) ?? "{}";
  return createHash("sha256").update(serialized).digest("hex");
}

/**
 * Persist the approval gate and request together while holding the task row lock.
 * A concurrent worker can therefore neither claim the task between the setting
 * and its approval request, nor create duplicate pending requests.
 */
export async function requestTaskApproval(
  agent: Pick<AgentIdentity, "id">,
  input: {
    organizationId: string;
    taskId: string;
    permissions: Array<"read" | "update" | "delete" | "send" | "spend">;
    tool: string;
    payload?: Record<string, unknown>;
  }
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`usage:${input.organizationId}:agent_run`}))`
    );
    const [task] = await tx
      .select({ status: agentTask.status })
      .from(agentTask)
      .where(
        and(
          eq(agentTask.id, input.taskId),
          eq(agentTask.organizationId, input.organizationId)
        )
      )
      .for("update")
      .limit(1);
    if (!task) {
      return { outcome: "not_found" as const };
    }
    if (task.status !== "pending") {
      return { outcome: "not_pending" as const };
    }

    const permissions = [...input.permissions].sort().join(", ");
    const reason = `Agent action requires approval: ${permissions} permission for ${input.tool} (payload sha256:${approvalPayloadHash(input.payload)}).`;
    const [existing] = await tx
      .select({ status: agentApproval.status, reason: agentApproval.reason })
      .from(agentApproval)
      .where(
        and(
          eq(agentApproval.taskId, input.taskId),
          eq(agentApproval.organizationId, input.organizationId)
        )
      )
      .orderBy(desc(agentApproval.createdAt), desc(agentApproval.id))
      .limit(1);
    if (existing?.reason === reason && existing.status === "approved") {
      return { outcome: "approved" as const };
    }
    if (existing?.reason === reason && existing.status === "pending") {
      return { outcome: "pending" as const };
    }
    if (existing?.reason === reason && existing.status === "rejected") {
      return { outcome: "rejected" as const };
    }

    await tx
      .update(agentTask)
      .set({ approvalRequired: true })
      .where(
        and(
          eq(agentTask.id, input.taskId),
          eq(agentTask.organizationId, input.organizationId),
          eq(agentTask.status, "pending")
        )
      );
    const [approval] = await tx
      .insert(agentApproval)
      .values({
        organizationId: input.organizationId,
        taskId: input.taskId,
        requestedBy: agent.id,
        reason,
      })
      .returning({ id: agentApproval.id });
    return { outcome: "pending" as const, approvalId: approval?.id ?? null };
  });
}

export async function listDeployments(organizationId: string, limit = 50) {
  return db
    .select()
    .from(agentDeployment)
    .where(eq(agentDeployment.organizationId, organizationId))
    .orderBy(desc(agentDeployment.createdAt))
    .limit(Math.min(limit, 200));
}

export async function recordDeployment(
  agent: AgentIdentity,
  input: {
    organizationId: string;
    environment?: string;
    commitSha?: string | null;
    deploymentId?: string | null;
    status?: string;
    notes?: string | null;
    rollbackOf?: string | null;
  }
) {
  const [row] = await db
    .insert(agentDeployment)
    .values({
      organizationId: input.organizationId,
      environment: input.environment ?? "production",
      commitSha: input.commitSha ?? null,
      deploymentId: input.deploymentId ?? null,
      status: input.status ?? "pending",
      notes: input.notes ?? null,
      rollbackOf: input.rollbackOf ?? null,
      agentId: agent.id,
    })
    .returning();
  return row;
}

export async function recentAgentActivity(organizationId: string, limit = 20) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return db
    .select({
      slug: agentIdentity.slug,
      displayName: agentIdentity.displayName,
      lastSeenAt: agentIdentity.lastSeenAt,
      status: agentIdentity.status,
    })
    .from(agentIdentity)
    .where(
      and(
        gte(agentIdentity.lastSeenAt, since),
        eq(agentIdentity.organizationId, organizationId)
      )
    )
    .orderBy(desc(agentIdentity.lastSeenAt))
    .limit(limit);
}

export async function listApprovals(
  organizationId: string,
  options: {
    status?: string;
    limit?: number;
    viewerUserId?: string | null;
  } = {}
) {
  const filters: (ReturnType<typeof eq> | undefined)[] = [
    eq(agentApproval.organizationId, organizationId),
    taskRecordViewerPredicate(agentApproval.taskId, options.viewerUserId),
  ];
  if (options.status) {
    filters.push(eq(agentApproval.status, options.status));
  }
  return db
    .select()
    .from(agentApproval)
    .where(and(...filters))
    .orderBy(desc(agentApproval.createdAt), desc(agentApproval.id))
    .limit(Math.min(options.limit ?? 50, 200));
}

/**
 * A decision is a single conditional UPDATE: the row must still be pending and
 * must belong to the caller's organisation. Two decisions cannot both win, and
 * a decision on another tenant's approval matches no row.
 */
/** Thrown when a decision is refused before any row is touched. */
export class ApprovalDecisionError extends Error {
  readonly code: "reason_required" | "reason_too_short" | "reason_too_long";

  constructor(code: ApprovalDecisionError["code"]) {
    super(code);
    this.code = code;
    this.name = "ApprovalDecisionError";
  }
}

export const MIN_REJECTION_REASON = 4;
export const MAX_REJECTION_REASON = 1000;

/**
 * Deciding an approval.
 *
 * The reason rule lives here rather than in the route, because a route is only
 * one of the callers: a job, a script, or tomorrow's endpoint would otherwise
 * bypass it. The route keeps its own copy as a second layer, so a malformed
 * request is refused before this function is even reached.
 *
 * A rejection refuses somebody's work and has to be explainable afterwards, so it
 * must carry a reason. An approval may carry one, and does not need it.
 */
export async function decideApproval(input: {
  organizationId: string;
  viewerUserId?: string | null;
  approvalId: string;
  decision: "approved" | "rejected";
  decidedBy: string;
  reason?: string;
}) {
  const reason = (input.reason ?? "").trim();

  if (input.decision === "rejected") {
    if (reason.length === 0) {
      throw new ApprovalDecisionError("reason_required");
    }
    if (reason.length < MIN_REJECTION_REASON) {
      throw new ApprovalDecisionError("reason_too_short");
    }
  }
  if (reason.length > MAX_REJECTION_REASON) {
    throw new ApprovalDecisionError("reason_too_long");
  }

  // The transition and its audit row are one unit of work. If the insert fails,
  // the approval stays pending; if the transition loses a race, no audit row is
  // written for the loser. Either way the two can never disagree.
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(agentApproval)
      .set({
        status: input.decision,
        decidedBy: input.decidedBy.slice(0, 64),
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(agentApproval.id, input.approvalId),
          eq(agentApproval.organizationId, input.organizationId),
          eq(agentApproval.status, "pending"),
          taskRecordViewerPredicate(agentApproval.taskId, input.viewerUserId)
        )
      )
      .returning();

    // No row means "already decided", "not this tenant" or "does not exist".
    // All three are silent: a losing attempt leaves no trace to duplicate.
    if (!row) {
      return null;
    }

    await tx.insert(agentDecision).values({
      organizationId: input.organizationId,
      agentId: null,
      title: `Approval ${input.decision}: ${row.reason}`.slice(0, 200),
      body: reason.length > 0 ? reason : "(no reason given for approval)",
      state:
        input.decision === "approved"
          ? "APPROVAL_APPROVED"
          : "APPROVAL_REJECTED",
      taskId: row.taskId,
      // Unique index in migration 0033 makes a second record impossible even if
      // two transactions were somehow to reach this line.
      approvalId: row.id,
    });

    return row;
  });
}

export async function failPendingTask(input: {
  organizationId: string;
  taskId: string;
  reason: string;
  viewerUserId?: string | null;
  status?: "failed" | "blocked";
}) {
  return withTaskUsageLock(input.organizationId, async () => {
    const [row] = await db
      .update(agentTask)
      .set({
        status: input.status ?? "failed",
        evidence: input.reason.slice(0, 8000),
      })
      .where(
        and(
          eq(agentTask.id, input.taskId),
          eq(agentTask.organizationId, input.organizationId),
          taskViewerPredicate(input.viewerUserId),
          eq(agentTask.status, "pending")
        )
      )
      .returning();
    if (row) {
      await releaseUnusedTaskAgentUsage(row);
    }
    return row ?? null;
  });
}

export async function cancelTask(input: {
  organizationId: string;
  viewerUserId?: string | null;
  taskId: string;
  reason: string;
  by: string;
}) {
  return withTaskUsageLock(input.organizationId, () => cancelTaskLocked(input));
}

async function cancelTaskLocked(input: {
  organizationId: string;
  viewerUserId?: string | null;
  taskId: string;
  reason: string;
  by: string;
}) {
  const [row] = await db
    .update(agentTask)
    .set({ status: "cancelled", evidence: input.reason.slice(0, 8000) })
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        taskViewerPredicate(input.viewerUserId),
        or(eq(agentTask.status, "pending"), eq(agentTask.status, "in_progress"))
      )
    )
    .returning();

  if (row) {
    await releaseUnusedTaskAgentUsage(row);
    // History, not decoration: the reason and the actor are stored where the
    // interface reads them, so a cancelled task explains itself later.
    await recordDecision(null, {
      organizationId: input.organizationId,
      title: `Cancelled: ${row.title}`.slice(0, 200),
      body: input.reason,
      state: "CANCELLED",
      taskId: row.id,
    });
  }

  return row ?? null;
}

/**
 * Puts a failed or cancelled task back in the queue, and records why.
 *
 * A retry is a real state transition with conditions, never a status edit:
 *   - only failed or cancelled work is retryable, so a completed task cannot be
 *     quietly re-run and lose its evidence;
 *   - a task whose approval was rejected is refused, because retrying must not
 *     become the way to execute something a human said no to;
 *   - the previous owner and evidence are cleared, so the next claimer starts
 *     from the task rather than from somebody else's failure.
 */
export async function retryTask(input: {
  organizationId: string;
  viewerUserId?: string | null;
  taskId: string;
  by: string;
  reason: string;
}): Promise<
  | { ok: true; task: typeof agentTask.$inferSelect }
  | {
      ok: false;
      error: "task_not_found" | "not_retryable" | "approval_rejected";
    }
> {
  return withTaskUsageLock(input.organizationId, () => retryTaskLocked(input));
}

async function retryTaskLocked(input: {
  organizationId: string;
  viewerUserId?: string | null;
  taskId: string;
  by: string;
  reason: string;
}): Promise<
  | { ok: true; task: typeof agentTask.$inferSelect }
  | {
      ok: false;
      error: "task_not_found" | "not_retryable" | "approval_rejected";
    }
> {
  const [target] = await db
    .select({
      status: agentTask.status,
      title: agentTask.title,
      approvalRequired: agentTask.approvalRequired,
      ownerAgentId: agentTask.ownerAgentId,
    })
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        taskViewerPredicate(input.viewerUserId)
      )
    )
    .limit(1);

  if (!target) {
    return { ok: false, error: "task_not_found" };
  }
  if (target.status !== "failed" && target.status !== "cancelled") {
    return { ok: false, error: "not_retryable" };
  }
  if (target.approvalRequired) {
    const state = await approvalState(input.taskId, input.organizationId);
    if (state === "rejected") {
      return { ok: false, error: "approval_rejected" };
    }
  }

  // A platform check stays with the workspace's internal inspector: it is the only agent
  // meant to run it, and an unassigned retry would never reach it.
  const keepOwner =
    target.ownerAgentId !== null &&
    (await isInspectorAgent({
      organizationId: input.organizationId,
      agentId: target.ownerAgentId,
    }));

  // Conditional on the status that was read, so a retry racing a late report or a
  // second retry cannot both win.
  const [row] = await db
    .update(agentTask)
    .set({
      status: "pending",
      ownerAgentId: keepOwner ? target.ownerAgentId : null,
      claimedAt: null,
      reportedAt: null,
      evidence: null,
    })
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        taskViewerPredicate(input.viewerUserId),
        inArray(agentTask.status, ["failed", "cancelled"])
      )
    )
    .returning();

  if (!row) {
    return { ok: false, error: "not_retryable" };
  }

  await recordDecision(null, {
    organizationId: input.organizationId,
    title: `Retry: ${row.title}`.slice(0, 200),
    body: `Was ${target.status}. ${input.reason} (by ${input.by})`,
    state: "RETRY",
    taskId: row.id,
  });

  return { ok: true, task: row };
}

/**
 * A fresh task copied from a finished one, for work whose attempt budget is spent.
 *
 * Retrying such a task only puts it back in the queue, where the worker stops it at the
 * attempt limit. Starting a new task keeps the old one (and its failure history) exactly as
 * it was, and gives the work a clean budget. Only failed or cancelled tasks qualify, approval
 * still applies, and the inspector keeps its platform checks.
 */
export async function restartTask(input: {
  organizationId: string;
  taskId: string;
  by: string;
  reason: string;
}): Promise<
  | { ok: true; task: typeof agentTask.$inferSelect; reused: boolean }
  | {
      ok: false;
      error: "task_not_found" | "not_restartable" | "approval_rejected";
    }
> {
  const [source] = await db
    .select()
    .from(agentTask)
    .where(
      and(
        eq(agentTask.id, input.taskId),
        eq(agentTask.organizationId, input.organizationId),
        taskViewerPredicate(input.by)
      )
    )
    .limit(1);
  if (!source) {
    return { ok: false, error: "task_not_found" };
  }
  if (source.status !== "failed" && source.status !== "cancelled") {
    return { ok: false, error: "not_restartable" };
  }
  // Personal connector restarts require fresh user admission and are not copied.
  // The internal inspector remains restartable under its original actor.
  const tool = (source.payload as { tool?: unknown } | null)?.tool;
  if (
    (source.actorUserId && source.actorUserId !== input.by) ||
    typeof tool !== "string" ||
    !WORKSPACE_ONLY_TASKS.includes(tool)
  ) {
    return { ok: false, error: "not_restartable" };
  }
  if (source.approvalRequired) {
    const state = await approvalState(input.taskId, input.organizationId);
    if (state === "rejected") {
      return { ok: false, error: "approval_rejected" };
    }
  }
  const keepOwner =
    source.ownerAgentId !== null &&
    (await isInspectorAgent({
      organizationId: input.organizationId,
      agentId: source.ownerAgentId,
    }));

  // One successor per old task. A lost response or double submission returns it
  // instead of minting another attempt. The primary key also handles a true race.
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        "zooka:agent-task:restart:v1",
        input.organizationId,
        source.id,
      ])
    )
    .digest("hex");
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const values = taskValues({
    organizationId: input.organizationId,
    title: source.title,
    instruction: source.instruction,
    ownerAgentId: keepOwner ? source.ownerAgentId : null,
    priority: source.priority as CreateTaskInput["priority"],
    dependencies: (source.dependencies ??
      []) as CreateTaskInput["dependencies"],
    environment: source.environment as CreateTaskInput["environment"],
    approvalRequired: source.approvalRequired,
    rollbackPlan: source.rollbackPlan,
    projectId: source.projectId,
    payload: source.payload as CreateTaskInput["payload"],
    createdBy: `restart:${input.by}`.slice(0, 64),
    actorUserId: source.actorUserId,
  });

  const [task] = await db
    .insert(agentTask)
    .values({ ...values, id })
    .onConflictDoNothing({ target: agentTask.id })
    .returning();
  if (!task) {
    const existing = await getTask({
      organizationId: input.organizationId,
      taskId: id,
      viewerUserId: input.by,
    });
    if (!existing) {
      return { ok: false, error: "not_restartable" };
    }
    return { ok: true, task: existing, reused: true };
  }

  await recordDecision(null, {
    organizationId: input.organizationId,
    title: `New run: ${source.title}`.slice(0, 200),
    body: `Was ${source.status}; attempts kept on this task. New task ${task.id}. ${input.reason} (by ${input.by})`,
    state: "RETRY",
    taskId: source.id,
  });

  return { ok: true, task, reused: false };
}

/** Decisions attached to one task: retries, cancellations, the audit trail. */
export async function listTaskHistory(
  organizationId: string,
  taskId: string,
  limit = 50,
  viewerUserId?: string | null
) {
  return db
    .select()
    .from(agentDecision)
    .where(
      and(
        eq(agentDecision.organizationId, organizationId),
        eq(agentDecision.taskId, taskId),
        taskRecordViewerPredicate(agentDecision.taskId, viewerUserId)
      )
    )
    .orderBy(desc(agentDecision.createdAt))
    .limit(Math.min(limit, 100));
}

/**
 * One page of execution history, newest first.
 *
 * Ordered by (createdAt DESC, id DESC) so the order is total even when timestamps
 * collide, and filtered by keyset so a page never repeats or skips a row. The
 * organisation is a mandatory argument, not an option: there is no way to ask for
 * a page without saying whose page it is.
 *
 * The boundary comparison is written as plain column versus bound parameter, so
 * `AgentTask_organizationId_createdAt_idx` can serve both the filter and the
 * order. An earlier version wrapped the column in date_trunc to align a
 * millisecond cursor with microsecond rows; that worked but forced a sequential
 * scan. The cursor now carries the row's exact timestamp text instead, which is
 * exact and index-friendly at the same time.
 */
export async function listTaskPage(options: {
  organizationId: string;
  viewerUserId?: string | null;
  status?: string;
  limit?: number;
  cursor?: Cursor | null;
}): Promise<{
  tasks: (typeof agentTask.$inferSelect)[];
  nextCursor: string | null;
}> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const cursor = options.cursor ?? null;

  const conditions = [
    eq(agentTask.organizationId, options.organizationId),
    taskViewerPredicate(options.viewerUserId),
  ];
  if (options.status) {
    conditions.push(eq(agentTask.status, options.status));
  }
  if (cursor) {
    const boundary = sql`${cursor.stamp}::timestamp`;
    const beforeCursor = or(
      lt(agentTask.createdAt, boundary),
      and(eq(agentTask.createdAt, boundary), lt(agentTask.id, cursor.id))
    );
    if (!beforeCursor) {
      throw new Error("Missing execution cursor predicate");
    }
    conditions.push(beforeCursor);
  }

  // One extra row answers "is there a next page" without a second query.
  const rows = await db
    .select()
    .from(agentTask)
    .where(and(...conditions))
    .orderBy(desc(agentTask.createdAt), desc(agentTask.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const last = page.at(-1);
  if (!hasMore || !last) {
    return { tasks: page, nextCursor: null };
  }

  // The last row's timestamp as the database renders it, microseconds included.
  // Read by primary key, so it costs one index lookup and cannot drift from the
  // page that was just returned.
  const [exact] = await db
    .select({
      stamp: sql<string>`to_char(${agentTask.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
    })
    .from(agentTask)
    .where(eq(agentTask.id, last.id))
    .limit(1);

  return {
    tasks: page,
    nextCursor: encodeCursor(exact?.stamp ?? last.createdAt, last.id),
  };
}

/** The tenant-scoped handle, for Commander modules outside this file. */
export const commanderDb = db;
