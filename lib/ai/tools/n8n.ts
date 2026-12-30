import { inCurrentIntegrationScope, integrationActor, integrationDbPhases } from "@/lib/integrations/db-phase";
import { tool } from "ai";
import { z } from "zod";
import { buildN8nAdminOverview } from "@/lib/integrations/n8n/admin-overview";
import { getN8nCredentials } from "@/lib/integrations/n8n/store";
import { guardedFetch } from "@/lib/studio/outbound-guard";

/**
 * Lets the agent hand work to the workspace's OWN n8n instance: the user pastes
 * their server URL and API key in Settings, and every automation stays on their
 * infrastructure. Nothing here talks to any shared or platform-owned n8n.
 */
export function createN8nTools(organizationId: string, userId?: string | null) {
  const runDb = userId ? integrationDbPhases({ organizationId, userId }) : inCurrentIntegrationScope;
  return {
    listN8nWorkflows: tool({
      description:
        "List the workflows on this workspace's own n8n server: name, active flag, last update. Read-only; respects the workspace's workflow scope (another project's workflows are not shown). Never runs a workflow.",
      inputSchema: z.object({}),
      execute: async () => {
        const overview = await buildN8nAdminOverview(organizationId, undefined, runDb);
        if (overview.stage === "not_configured" || overview.probeError) {
          return {
            ok: false,
            stage: overview.stage,
            error:
              overview.probeError ?? "n8n is not connected for this workspace.",
          };
        }
        return {
          ok: true,
          stage: overview.stage,
          workflowCount: overview.workflows.length,
          activeWorkflowCount: overview.workflows.filter((w) => w.active)
            .length,
          workflows: overview.workflows
            .slice(0, 25)
            .map(({ id, name, active, updatedAt }) => ({
              id,
              name,
              active,
              updatedAt,
            })),
        };
      },
    }),
    runN8nWorkflow: tool({
      description:
        'Trigger a workflow on the workspace\'s own n8n server through its webhook path (for example "/webhook/my-flow"). Use it when the user asks to run, start or publish something through their n8n automation.',
      inputSchema: z.object({
        webhookPath: z
          .string()
          .describe(
            "Webhook path as configured in the user's n8n workflow, e.g. /webhook/zooka-publish"
          ),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("JSON body to send to the workflow"),
      }),
      execute: async ({
        webhookPath,
        payload,
      }: {
        webhookPath: string;
        payload?: Record<string, unknown>;
      }) => {
        const credentials = await runDb(() => getN8nCredentials(organizationId, integrationActor(runDb, organizationId)?.userId ?? null));
        if (!credentials) {
          return {
            ok: false,
            error:
              "No n8n connection for this workspace. Ask the user to connect their own n8n server in Settings, Integrations.",
          };
        }
        const path = webhookPath.startsWith("/")
          ? webhookPath
          : `/${webhookPath}`;
        const url = `${credentials.baseUrl}${path}`;
        try {
          const response = await guardedFetch(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "X-N8N-API-KEY": credentials.apiKey,
            },
            body: JSON.stringify(payload ?? {}),
            cache: "no-store",
            signal: AbortSignal.timeout(20_000),
          }, { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } });
          const text = (await response.text()).slice(0, 1200);
          return { ok: response.ok, status: response.status, body: text, url };
        } catch {
          return { ok: false, error: "unreachable", url };
        }
      },
    }),
  };
}
