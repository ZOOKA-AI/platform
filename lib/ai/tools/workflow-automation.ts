import "server-only";

import { createHash } from "node:crypto";
import { tool } from "ai";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { isEmergencyStopped } from "@/lib/agents/emergency";
import { adminDb, getWorkspaceForUser } from "@/lib/db/queries";
import { webhookEvent } from "@/lib/db/schema";
import { getWorkspaceSecretValue } from "@/lib/db/workspace-secrets";
import {
  type IntegrationDbPhase,
  integrationDbPhases,
} from "@/lib/integrations/db-phase";
import { isInScope, workflowScope } from "@/lib/integrations/n8n/scope";
import {
  getN8nCredentials,
  type N8nCredentials,
} from "@/lib/integrations/n8n/store";
import {
  limitMcpResponse,
  type McpRegistry,
  mcpInput,
  platformMcpRegistry,
  runRegisteredMcpRead,
} from "@/lib/mcp/client-adapter";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { claimWebhookEvent } from "@/lib/webhooks/events";

import {
  approvedPayload,
  workflowId as id,
  pinnedReceiverMatches,
  receiverSuffix,
  verifiedUnbilled,
  type WorkflowRoute,
  workflowManifest,
} from "./workflow-notification";

interface WorkflowContext {
  organizationId: string;
  userId: string;
  chatId: string;
  routeScope?: WorkflowRoute;
  authority?: WorkflowAuthority;
}
export interface WorkflowAuthority {
  routeScope: WorkflowRoute;
  organizationId: string;
  userId: string;
  canUse(manage: boolean): Promise<boolean>;
  readSecret(name: string): Promise<string | null>;
  n8nCredentials(): Promise<N8nCredentials | null>;
  verifiedCostEvidence(): Promise<string | null>;
  claim(key: string, fingerprint: string): Promise<boolean>;
  receipt(key: string): Promise<unknown>;
  accept(key: string, fingerprint: string, httpStatus: number): Promise<void>;
  runDb: IntegrationDbPhase;
  mcpServers: McpRegistry;
}
const triggerInput = z
  .object({
    workflowId: id,
    workflowVersion: id,
    payload: z
      .record(
        z.string().min(1).max(64),
        z.union([
          z.string().max(2048),
          z.boolean(),
          z.number().finite(),
          z.null(),
        ])
      )
      .refine(
        (payload) =>
          Object.keys(payload).length <= 16 &&
          Buffer.byteLength(JSON.stringify(payload)) <= 8192
      )
      .optional(),
  })
  .strict();

const receiptProvider = "agent-n8n-dispatch";
function digest(parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
function receiptKey(key: string) {
  return and(
    eq(webhookEvent.provider, receiptProvider),
    eq(webhookEvent.externalId, key)
  );
}

function platformAuthority({
  organizationId,
  userId,
}: WorkflowContext): WorkflowAuthority {
  const runDb = integrationDbPhases({ organizationId, userId });
  return {
    organizationId,
    userId,
    routeScope: "platform",
    runDb,
    mcpServers: platformMcpRegistry,
    canUse: (manage) =>
      runDb(async () => {
        const workspace = await getWorkspaceForUser(userId, organizationId);
        return (
          workspace?.id === organizationId &&
          (!manage ||
            workspace.role === "owner" ||
            workspace.role === "admin") &&
          !(await isEmergencyStopped(organizationId))
        );
      }),
    readSecret: (name) =>
      runDb(() => getWorkspaceSecretValue(organizationId, name)),
    n8nCredentials: () =>
      runDb(() => getN8nCredentials(organizationId, userId)),
    verifiedCostEvidence: async () =>
      process.env.ZOOKA_N8N_UNMETERED_DELIVERIES ?? null,
    claim: (externalId, fingerprint) =>
      claimWebhookEvent({
        provider: receiptProvider,
        externalId,
        payload: { fingerprint, stage: "claimed" },
        failClosed: true,
      }),
    receipt: async (key) => {
      const [row] = await adminDb()
        .select({ payload: webhookEvent.payload })
        .from(webhookEvent)
        .where(receiptKey(key))
        .limit(1);
      return row?.payload ?? null;
    },
    accept: async (key, fingerprint, httpStatus) => {
      await adminDb()
        .update(webhookEvent)
        .set({ payload: { fingerprint, stage: "accepted", httpStatus } })
        .where(receiptKey(key));
    },
  };
}
function refused(workflowId: string, error: string) {
  return { ok: false, workflowId, status: "blocked" as const, error };
}

export function createWorkflowAutomationTools(ctx: WorkflowContext) {
  const { organizationId, userId, chatId } = ctx;
  const routeScope = ctx.routeScope ?? "platform";
  const candidate =
    ctx.authority ??
    (routeScope === "platform" ? platformAuthority(ctx) : undefined);
  const authority =
    candidate?.routeScope === routeScope &&
    candidate.organizationId === organizationId &&
    candidate.userId === userId &&
    chatId
      ? candidate
      : undefined;
  async function workflows() {
    const raw = await authority?.readSecret("N8N_APPROVED_WORKFLOWS");
    if (!raw || Buffer.byteLength(raw) > 32_768) {
      return [];
    }
    const entries = workflowManifest.parse(JSON.parse(raw));
    const scope = routeScope === "platform" ? workflowScope() : null;
    return entries.filter(
      (entry) =>
        entry.routeScope === routeScope && isInScope(entry.workflowId, scope)
    );
  }
  return {
    list_approved_n8n_workflows: tool({
      description:
        "List enrolled n8n versions and configured delivery channels for this scope. Enrollment does not establish readiness or spend authority.",
      inputSchema: z.object({}).strict(),
      execute: async () => {
        try {
          if (!authority || !(await authority.canUse(true))) {
            return { ok: false, error: "workspace_access_denied" };
          }
          return {
            ok: true,
            source: "workspace_registry",
            workflows: (await workflows()).map(
              ({ workflowId, workflowVersion, delivery }) => ({
                workflowId,
                workflowVersion,
                ...(delivery
                  ? { channel: delivery.channel, recipient: delivery.recipient }
                  : {}),
              })
            ),
          };
        } catch {
          return { ok: false, error: "workflow_registry_unavailable" };
        }
      },
    }),
    trigger_n8n_workflow: tool({
      description:
        "Request human approval to resume one enrolled, pinned n8n execution. For delivery specify payload.channel, recipient, message and for email subject. The receipt proves that n8n accepted the resume request. It does not verify recipient delivery.",
      needsApproval: true,
      inputSchema: triggerInput,
      execute: async (input, options) => {
        const { workflowId, workflowVersion, payload = {} } = input;
        if (
          !triggerInput.safeParse(input).success ||
          !options?.toolCallId ||
          options.toolCallId.length > 256
        ) {
          return refused(workflowId, "invalid_request");
        }
        const callKey = digest([
          "approval",
          routeScope,
          organizationId,
          userId,
          chatId,
          options.toolCallId,
        ]);
        const fingerprint = digest([
          routeScope,
          workflowId,
          workflowVersion,
          JSON.stringify(
            Object.entries(payload).sort(([a], [b]) => a.localeCompare(b))
          ),
        ]);
        const uncertain = () => ({
          ok: false,
          workflowId,
          status: "not_confirmed" as const,
          error: "verify_execution_before_another_request",
        });
        const recovered = (stored: unknown) => {
          const prior = z
            .object({
              fingerprint: z.literal(fingerprint),
              stage: z.literal("accepted"),
              httpStatus: z.number().int().min(200).max(299),
            })
            .safeParse(stored);
          return prior.success
            ? {
                ok: true,
                workflowId,
                status: "accepted" as const,
                httpStatus: prior.data.httpStatus,
              }
            : uncertain();
        };
        const deadline = AbortSignal.timeout(15_000);
        const signal = options.abortSignal
          ? AbortSignal.any([options.abortSignal, deadline])
          : deadline;
        let claimed = false;
        try {
          if (!authority || !(await authority.canUse(true))) {
            return refused(workflowId, "workspace_access_denied");
          }
          const previous = await authority.receipt(callKey);
          if (previous) {
            return recovered(previous);
          }
          const matches = (await workflows()).filter(
            (entry) => entry.workflowId === workflowId
          );
          if (
            matches.length !== 1 ||
            matches[0].workflowVersion !== workflowVersion
          ) {
            return refused(workflowId, "workflow_not_enrolled");
          }
          const enrolled = matches[0];
          if (!approvedPayload(enrolled, payload)) {
            return refused(workflowId, "delivery_details_do_not_match");
          }
          if (
            !verifiedUnbilled(
              await authority.verifiedCostEvidence(),
              organizationId,
              enrolled
            )
          ) {
            return refused(workflowId, "verified_cost_coverage_required");
          }
          const [creds, token] = await Promise.all([
            authority.n8nCredentials(),
            authority.readSecret("N8N_WEBHOOK_TOKEN"),
          ]);
          if (
            !token ||
            token.length > 2048 ||
            !creds?.apiKey ||
            creds.baseUrl !== enrolled.origin
          ) {
            return refused(workflowId, "not_configured");
          }
          const snapshot = await guardedFetch(
            enrolled.origin +
              "/api/v1/executions/" +
              enrolled.executionId +
              "?includeData=true",
            {
              headers: {
                "X-N8N-API-KEY": creds.apiKey,
                accept: "application/json",
              },
              cache: "no-store",
              signal,
            },
            { maxHops: 0 }
          );
          if (!snapshot.ok) {
            await snapshot.body?.cancel();
            return refused(workflowId, "execution_snapshot_unavailable");
          }
          if (
            !pinnedReceiverMatches(
              await limitMcpResponse(snapshot, 256 * 1024).json(),
              enrolled,
              organizationId
            )
          ) {
            return refused(workflowId, "pinned_execution_unverified");
          }
          if (!(await authority.canUse(true))) {
            return refused(workflowId, "workspace_access_denied");
          }
          // One forwarded call per durable approval, and one approval per one-shot, immutable execution.
          claimed = await authority.claim(callKey, fingerprint);
          if (!claimed) {
            return recovered(await authority.receipt(callKey));
          }
          const instanceKey = digest([
            "execution",
            routeScope,
            organizationId,
            enrolled.origin,
            enrolled.executionId,
          ]);
          if (!(await authority.claim(instanceKey, fingerprint))) {
            return uncertain();
          }
          const endpoint = new URL(
            "/webhook-waiting/" +
              enrolled.executionId +
              "/" +
              receiverSuffix(routeScope, organizationId),
            enrolled.origin
          );
          endpoint.searchParams.set("signature", enrolled.resumeSignature);
          const response = await guardedFetch(
            endpoint.href,
            {
              method: "POST",
              cache: "no-store",
              signal,
              headers: {
                "content-type": "application/json",
                "X-Zooka-Workflow-Token": token,
                "Idempotency-Key": callKey,
              },
              body: JSON.stringify({
                routeScope,
                workflowId,
                workflowVersion,
                executionId: enrolled.executionId,
                payload,
              }),
            },
            { maxHops: 0 }
          );
          response.body?.cancel().catch(() => undefined);
          if (!response.ok) {
            return uncertain();
          }
          await authority.accept(callKey, fingerprint, response.status);
          return {
            ok: true,
            workflowId,
            status: "accepted" as const,
            httpStatus: response.status,
          };
        } catch {
          return claimed
            ? uncertain()
            : refused(workflowId, "workflow_verification_unavailable");
        }
      },
    }),
    mcp_client: tool({
      description:
        "Discover, list and call only vetted read operations on the registered MCP servers for this scope.",
      inputSchema: mcpInput,
      execute: async (input, options) => {
        try {
          if (
            !authority ||
            !mcpInput.safeParse(input).success ||
            !(await authority.canUse(false))
          ) {
            return { ok: false, code: "permission_denied" };
          }
          return await runRegisteredMcpRead(
            organizationId,
            authority.runDb,
            input,
            options.abortSignal,
            authority.mcpServers
          );
        } catch {
          return { ok: false, code: "mcp_unavailable" };
        }
      },
    }),
  };
}
