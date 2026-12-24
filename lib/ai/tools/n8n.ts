import { tool } from "ai";
import { z } from "zod";
import {
  inCurrentIntegrationScope,
  integrationDbPhases,
} from "@/lib/integrations/db-phase";
import { buildN8nAdminOverview } from "@/lib/integrations/n8n/admin-overview";

/**
 * Lets the agent hand work to the workspace's OWN n8n instance: the user pastes
 * their server URL and API key in Settings, and every automation stays on their
 * infrastructure. Nothing here talks to any shared or platform-owned n8n.
 */
export function createN8nTools(organizationId: string, userId?: string | null) {
  const runDb = userId
    ? integrationDbPhases({ organizationId, userId })
    : inCurrentIntegrationScope;
  return {
    listN8nWorkflows: tool({
      description:
        "List the workflows on this workspace's own n8n server: name, active flag, last update. Read-only; respects the workspace's workflow scope (another project's workflows are not shown). Never runs a workflow.",
      inputSchema: z.object({}),
      execute: async () => {
        const overview = await buildN8nAdminOverview(
          organizationId,
          undefined,
          runDb
        );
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
        "Legacy workflow requests use a path alone. List enrolled workflows with list_approved_n8n_workflows, then request a fresh approval using trigger_n8n_workflow with the selected ID and version.",
      needsApproval: true,
      inputSchema: z
        .object({
          webhookPath: z.string().max(256),
          payload: z.record(z.string(), z.unknown()).optional(),
        })
        .strict(),
      execute: async () => ({
        ok: false,
        status: "blocked",
        code: "workflow_version_required",
        error:
          "Select an enrolled workflow ID and version, then request approval with trigger_n8n_workflow.",
      }),
    }),
  };
}
