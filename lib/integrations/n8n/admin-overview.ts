import "server-only";

import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";

import { guardedFetch, OutboundBlocked } from "@/lib/studio/outbound-guard";
import { isInScope, workflowScope } from "./scope";
import { getN8nCredentials, type N8nCredentials } from "./store";
import { type WorkflowGraph, workflowGraph } from "./workflow-graph";

/**
 * Admin-only, read-only view of a workspace's own n8n instance.
 *
 * Two rules decide everything in this file:
 *
 * 1. Only GET. The dashboard exists so an owner can see what their automations are doing, not so a
 *    page render can start, stop, edit or delete one. There is no write verb anywhere below, and a
 *    test fails if one appears.
 * 2. A status is a measurement, not a stored fact. "Configured" means rows exist. "Connected" means
 *    an authenticated call to the instance just succeeded. A saved API key alone never earns a green
 *    badge, because the most common way an automation silently dies is a key that still looks stored.
 */

export type N8nStage =
  "not_configured" | "configured" | "connected" | "operational" | "agent_ready";

export interface N8nStageInput {
  configured: boolean;
  probeOk: boolean;
  activeWorkflows: number;
  lastSuccessAt: string | null;
  agentWebhookConfigured: boolean;
  now?: Date;
}

/** How long a successful run keeps an instance "operational" before it is merely "connected". */
const OPERATIONAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface N8nWorkflowSummary {
  id: string;
  name: string;
  active: boolean;
  updatedAt: string | null;
  /** n8n's own UI route for the workflow. Opening it is a normal browser navigation, not an API call. */
  deepLink: string;
  graph?: WorkflowGraph | null;
}

export interface N8nExecutionSummary {
  id: string;
  workflowId: string | null;
  workflowName: string | null;
  /** n8n's reported status, or "unknown" when the instance does not expose one. Never inferred. */
  status: string;
  startedAt: string | null;
  stoppedAt: string | null;
  finished: boolean;
}

export interface N8nAdminOverview {
  stage: N8nStage;
  baseUrl: string | null;
  /** Why the stage is not higher. Empty when the instance is operational. */
  reasons: string[];
  workflowCount: number;
  activeWorkflowCount: number;
  workflows: N8nWorkflowSummary[];
  executions: N8nExecutionSummary[];
  executionsAvailable?: boolean;
  errors: N8nExecutionSummary[];
  lastSuccessAt: string | null;
  probedAt: string;
  probeError:
    | "unreachable"
    | "unauthorized"
    | "bad_response"
    | "blocked_destination"
    | null;
}

/**
 * Pure: the whole status model in one place so it can be tested without a network or a database.
 * Each stage requires the one before it, so nothing can skip from "configured" to "operational".
 */
export function classifyN8nStage(input: N8nStageInput): {
  stage: N8nStage;
  reasons: string[];
} {
  if (!input.configured) {
    return { stage: "not_configured", reasons: ["no_credentials_stored"] };
  }
  if (!input.probeOk) {
    return { stage: "configured", reasons: ["authenticated_probe_failed"] };
  }
  if (input.activeWorkflows === 0) {
    return { stage: "connected", reasons: ["no_active_workflows"] };
  }
  const now = (input.now ?? new Date()).getTime();
  const last = input.lastSuccessAt
    ? Date.parse(input.lastSuccessAt)
    : Number.NaN;
  const recentSuccess =
    Number.isFinite(last) &&
    now - last <= OPERATIONAL_WINDOW_MS &&
    last <= now + 60_000;
  if (!recentSuccess) {
    return { stage: "connected", reasons: ["no_recent_successful_execution"] };
  }
  if (!input.agentWebhookConfigured) {
    return {
      stage: "operational",
      reasons: ["agent_webhook_key_not_configured"],
    };
  }
  return { stage: "agent_ready", reasons: [] };
}

type FetchOutcome =
  | { ok: true; payload: unknown }
  | {
      ok: false;
      error:
        | "unreachable"
        | "unauthorized"
        | "bad_response"
        | "blocked_destination";
    };

async function getJson(url: string, apiKey: string): Promise<FetchOutcome> {
  try {
    // The instance address is configuration, but the answer chooses where the next request goes, so
    // every hop is assessed: a redirect into loopback or a metadata address is refused, not followed.
    const response = await guardedFetch(
      url,
      {
        method: "GET",
        headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      },
      { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
    );
    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: "unauthorized" };
    }
    if (!response.ok) {
      return { ok: false, error: "bad_response" };
    }
    return { ok: true, payload: await response.json() };
  } catch (error) {
    if (error instanceof OutboundBlocked) {
      // A refusal by policy and a name that does not resolve are different failures: the first is a
      // destination we will never reach, the second is a network or configuration problem to fix.
      const refusals = new Set([
        "metadata_endpoint",
        "private_address",
        "host_not_allowed",
        "protocol_not_allowed",
        "credentials_in_url",
      ]);
      return {
        ok: false,
        error: refusals.has(error.reason)
          ? "blocked_destination"
          : "unreachable",
      };
    }
    return { ok: false, error: "unreachable" };
  }
}

function asArray(payload: unknown): Record<string, unknown>[] {
  const data = (payload as { data?: unknown } | null)?.data;
  return Array.isArray(data)
    ? data.filter(
        (row): row is Record<string, unknown> =>
          Boolean(row) && typeof row === "object"
      )
    : [];
}

function text(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === "string" && value ? value : null;
}

function normaliseStatus(row: Record<string, unknown>): string {
  const status = text(row, "status");
  if (status) {
    return status;
  }
  // Older instances omit status. Say so rather than guessing success from `finished`.
  return row.finished === true ? "finished_unknown" : "unknown";
}

/**
 * Reads one workspace's instance. The organization id is the only input, and the credential is looked
 * up by it, so a caller cannot point this at another tenant's n8n account.
 */
export async function buildN8nAdminOverview(
  organizationId: string,
  now: Date = new Date(),
  runDb: IntegrationDbPhase = inCurrentIntegrationScope,
  includeGraph = false
): Promise<N8nAdminOverview> {
  const probedAt = now.toISOString();
  const credentials: N8nCredentials | null = await runDb(() =>
    getN8nCredentials(
      organizationId,
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  );
  const base = {
    baseUrl: credentials?.baseUrl ?? null,
    workflowCount: 0,
    activeWorkflowCount: 0,
    workflows: [] as N8nWorkflowSummary[],
    executions: [] as N8nExecutionSummary[],
    errors: [] as N8nExecutionSummary[],
    lastSuccessAt: null as string | null,
    probedAt,
  };

  if (!credentials) {
    return {
      ...base,
      stage: "not_configured",
      reasons: ["no_credentials_stored"],
      probeError: null,
    };
  }

  const workflowsOutcome = await getJson(
    `${credentials.baseUrl}/api/v1/workflows?limit=250`,
    credentials.apiKey
  );

  if (!workflowsOutcome.ok) {
    // Stored but unproven: exactly the case that must never render as connected.
    return {
      ...base,
      stage: "configured",
      reasons: ["authenticated_probe_failed"],
      probeError: workflowsOutcome.error,
    };
  }

  // One instance can serve more than one business. When this workspace is scoped, the workflows it
  // does not own are dropped here, before they reach counts, execution names or the rendered table,
  // so a second project never appears inside this one's panel.
  const scope = workflowScope();

  const workflows: N8nWorkflowSummary[] = asArray(workflowsOutcome.payload)
    .map((row): N8nWorkflowSummary | null => {
      const id = text(row, "id");
      if (!id || !isInScope(id, scope)) {
        return null;
      }
      return {
        id,
        name: text(row, "name") ?? "(unnamed workflow)",
        active: row.active === true,
        updatedAt: text(row, "updatedAt"),
        ...(includeGraph ? { graph: workflowGraph(row) } : {}),
        deepLink: `${credentials.baseUrl}/workflow/${encodeURIComponent(id)}`,
      } satisfies N8nWorkflowSummary;
    })
    .filter((row): row is N8nWorkflowSummary => row !== null)
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)
    );

  const executionsOutcome = await getJson(
    `${credentials.baseUrl}/api/v1/executions?limit=40`,
    credentials.apiKey
  );
  const nameById = new Map(
    workflows.map((workflow) => [workflow.id, workflow.name])
  );
  const executions: N8nExecutionSummary[] = executionsOutcome.ok
    ? asArray(executionsOutcome.payload)
        .map((row) => {
          const id = text(row, "id");
          if (!id) {
            return null;
          }
          const workflowId = text(row, "workflowId");
          return {
            id,
            workflowId,
            workflowName: workflowId
              ? (nameById.get(workflowId) ?? null)
              : null,
            status: normaliseStatus(row),
            startedAt: text(row, "startedAt"),
            stoppedAt: text(row, "stoppedAt"),
            finished: row.finished === true,
          } satisfies N8nExecutionSummary;
        })
        .filter((row): row is N8nExecutionSummary => row !== null)
        // An execution with no workflow id cannot be attributed to this workspace, so it is not
        // counted as this workspace's activity either.
        .filter((row) =>
          row.workflowId ? isInScope(row.workflowId, scope) : false
        )
        .sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""))
    : [];

  const errors = executions.filter(
    (execution) =>
      execution.status === "error" ||
      execution.status === "crashed" ||
      execution.status === "failed"
  );
  const lastSuccessAt =
    executions
      .filter((execution) => execution.status === "success")
      .map((execution) => execution.stoppedAt ?? execution.startedAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;

  const agentWebhookConfigured = Boolean(
    process.env.AGENT_WEBHOOK_KEY ?? process.env.SOLAS_AGENT_KEY
  );

  const { stage, reasons } = classifyN8nStage({
    configured: true,
    probeOk: true,
    activeWorkflows: workflows.filter((workflow) => workflow.active).length,
    lastSuccessAt,
    agentWebhookConfigured,
    now,
  });

  return {
    ...base,
    stage,
    reasons,
    workflowCount: workflows.length,
    activeWorkflowCount: workflows.filter((workflow) => workflow.active).length,
    workflows,
    executions,
    ...(includeGraph ? { executionsAvailable: executionsOutcome.ok } : {}),
    errors,
    lastSuccessAt,
    probeError: null,
  };
}
