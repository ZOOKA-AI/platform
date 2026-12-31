import { tool } from "ai";
import { z } from "zod";
import {
  CONNECTOR_STATE_LABELS,
  needsReauthorization,
  reauthorizationUrl,
  resolveProviderId,
} from "@/lib/agent/connector-status";
import { resolveWorkspaceCredential } from "@/lib/agents/worker-credentials";
import { runConnectorOperation } from "@/lib/integrations/connectors/execute";
import {
  buildIntegrationMatrix,
  matrixTotals,
} from "@/lib/integrations/connectors/matrix";
import { probeIntegration } from "@/lib/integrations/connectors/probe";
import { isProbeable } from "@/lib/integrations/connectors/probeable";
import {
  CONNECTOR_SPECS,
  getConnectorSpec,
} from "@/lib/integrations/connectors/registry";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
  integrationDbPhases,
} from "@/lib/integrations/db-phase";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { getPlaybook } from "@/lib/integrations/playbooks";
import { INTEGRATION_PROVIDERS } from "@/lib/integrations/providers";
import { connectorSettingsHref } from "@/lib/integrations/settings-link";

/**
 * Providers that have their own agent tools instead of a declarative read spec. runConnectorRead
 * used to answer "unknown_provider" for them, which read as "this integration does not exist".
 */
export const DEDICATED_TOOLS: Record<string, string[]> = {
  github: [
    "listGitHubRepos",
    "readGitHubFile",
    "listGitHubIssues",
    "inspectGitHubBranch",
    "inspectGitHubPullRequest",
    "listGitHubPullRequestFiles",
    "listGitHubCheckRuns",
    "listGitHubCommitStatuses",
  ],
  // getGmailAccount returns the address without reading mail; searchGmail reads message headers.
  gmail: ["getGmailAccount", "searchGmail", "readGmailMessage"],
  google_drive: [
    "listGoogleDriveFiles",
    "searchGoogleDrive",
    "readGoogleDriveFile",
  ],
  google_calendar: ["listCalendarEvents"],
  google_ads: [
    "listGoogleAdsCustomers",
    "googleAdsAccountSummary",
    "runGoogleAdsQuery",
  ],
  n8n: ["listN8nWorkflows", "testConnectorConnection"],
  vercel: ["listVercelProjects", "testConnectorConnection"],
  supabase: ["testConnectorConnection"],
};

function dedicatedToolsFor(providerId: string) {
  return Object.hasOwn(DEDICATED_TOOLS, providerId)
    ? DEDICATED_TOOLS[providerId]
    : undefined;
}

/**
 * Generic connector tools. They work for any tenant because every call is scoped
 * to the calling workspace and uses that workspace's own encrypted credential.
 * Reads only: writes are declared but refused, so the agent can never spend,
 * publish or send on the strength of a chat message.
 */
const vercelProjectListSchema = z.object({
  projects: z.array(
    z.object({
      name: z.string().trim().min(1),
      framework: z.string().nullish(),
      updatedAt: z
        .number()
        .int()
        .nonnegative()
        .max(8_640_000_000_000_000)
        .nullish(),
      targets: z
        .object({
          production: z
            .object({
              readyState: z.string().nullish(),
              url: z.string().nullish(),
            })
            .nullish(),
        })
        .nullish(),
    })
  ),
});

/**
 * Vercel projects through the workspace's own credential only (no platform fallback: a tenant
 * must never see the platform's projects). Exported for tests.
 */
export async function listVercelProjectsFor(
  organizationId: string,
  limit: number,
  fetchImpl: typeof fetch = fetch,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const actor = integrationActor(runDb, organizationId);
  if (!actor) {
    return {
      ok: false,
      providerId: "vercel",
      code: "not_connected",
      error: "Connect your own Vercel account first.",
    };
  }
  const resolved = await runDb(() =>
    resolveWorkspaceCredential(organizationId, "vercel", actor.userId)
  );
  if (!resolved.ok) {
    return {
      ok: false,
      providerId: "vercel",
      code: "not_connected",
      error: resolved.detail,
    };
  }
  const response = await fetchImpl(
    `https://api.vercel.com/v9/projects?limit=${limit}`,
    {
      headers: { Authorization: `Bearer ${resolved.token}` },
      signal: AbortSignal.timeout(15_000),
    }
  );
  if (!response.ok) {
    return {
      ok: false,
      providerId: "vercel",
      code:
        response.status === 401 || response.status === 403
          ? "unauthorized"
          : "provider_error",
      httpStatus: response.status,
      error: `Vercel refused the project list (${response.status}).`,
    };
  }
  const body = vercelProjectListSchema.safeParse(
    await response.json().catch(() => null)
  );
  if (!body.success) {
    return {
      ok: false,
      providerId: "vercel",
      code: "provider_error",
      httpStatus: response.status,
      error: "Vercel did not return a project list.",
    };
  }
  return {
    ok: true,
    providerId: "vercel",
    httpStatus: response.status,
    projects: body.data.projects.slice(0, limit).map((p) => ({
      name: p.name,
      framework: p.framework ?? null,
      updatedAt:
        p.updatedAt == null ? null : new Date(p.updatedAt).toISOString(),
      production: p.targets?.production
        ? {
            state: p.targets.production.readyState ?? null,
            url: p.targets.production.url
              ? `https://${p.targets.production.url}`
              : null,
          }
        : null,
    })),
  };
}

export function createConnectorTools(
  organizationId: string,
  userId?: string | null,
  options: { chatId?: string } = {}
) {
  const returnTo = options.chatId ? `/chat/${options.chatId}` : null;
  const runDb = userId
    ? integrationDbPhases({ organizationId, userId })
    : inCurrentIntegrationScope;
  return {
    listConnectorMatrix: tool({
      description:
        "Return the SaaS integration capability matrix from the code registry: for every provider its canonical name (English + Arabic), catalogue status, whether documentation, the connector, agent tools and tenant isolation exist, which read operations are available, and what blocks it. Use the names exactly as returned; never infer or translate a provider name yourself. Never reports a live verification it did not perform.",
      inputSchema: z.object({}),
      execute: async () => {
        const rows = buildIntegrationMatrix();
        const status = await getLiveIntegrationStatus(organizationId, {
          runDb,
        });
        return {
          totals: matrixTotals(rows),
          note: "authenticationVerified and readOperationsVerified stay false here on purpose; run testConnectorConnection for a real proof.",
          rows: rows.map((row) => ({
            providerId: row.providerId,
            connected: status.connected.has(row.providerId),
            needsReconnect: status.needsReconnect.has(row.providerId),
            connectUrl: reauthorizationUrl(row.providerId, returnTo),
            name: row.name,
            nameAr: row.nameAr,
            catalogStatus: row.catalogStatus,
            documentationReady: row.documentationReady,
            providerImplemented: row.providerImplemented,
            agentToolsVerified: row.agentToolsVerified,
            multiTenantIsolationVerified: row.multiTenantIsolationVerified,
            readOperations: row.readOperations,
            blockers: row.blockers,
          })),
        };
      },
    }),

    testConnectorConnection: tool({
      description:
        "Prove one provider connection for this workspace with a live read-only call (identity or list endpoint) using the stored encrypted credential. Works for every connected provider: github, n8n, vercel, supabase, google_drive, gmail, google_calendar, google_ads, stripe, meta, instagram, linkedin, x and every key-based connector. Returns state (VERIFIED, NOT_CONNECTED, INVALID_CREDENTIAL, AUTH_EXPIRED, PERMISSION_DENIED, PROVIDER_UNAVAILABLE, TOOL_EXECUTION_FAILED), the provider's HTTP status, latency, and a reauthorizeUrl when the user must reconnect. INVALID_CREDENTIAL requires corrected connection details, not a network retry. Only VERIFIED is a pass.",
      inputSchema: z.object({
        providerId: z
          .string()
          .describe(
            "Provider id or name, e.g. github, n8n, vercel, supabase, google_drive, gmail, google_ads, slack."
          ),
      }),
      execute: async ({ providerId }) => {
        const resolved = resolveProviderId(providerId);
        if (!isProbeable(resolved)) {
          return {
            ok: false,
            providerId: resolved,
            state: "PROVIDER_UNAVAILABLE",
            code: "no_probe",
            error: `No live read path is implemented for "${resolved}" yet.`,
          };
        }
        const result = await probeIntegration({
          workspaceId: organizationId,
          providerId: resolved,
          userId: userId ?? null,
          runDb,
        });
        return {
          ok: result.ok,
          providerId: result.providerId,
          state: result.state,
          stateLabel: CONNECTOR_STATE_LABELS[result.state],
          code: result.code,
          httpStatus: result.httpStatus,
          account: result.account,
          detail: result.detail,
          latencyMs: result.latencyMs,
          checkedAt: result.checkedAt,
          ...(result.error ? { error: result.error } : {}),
          ...(needsReauthorization(result.state)
            ? {
                reauthorizeUrl: reauthorizationUrl(result.providerId, returnTo),
              }
            : {}),
        };
      },
    }),

    listVercelProjects: tool({
      description:
        "List this workspace's Vercel projects (name, framework, latest production deployment state and URL). Read-only, uses the workspace's own Vercel connection; never deploys, promotes or changes anything.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional(),
      }),
      execute: async ({ limit }) =>
        listVercelProjectsFor(organizationId, limit ?? 10, fetch, runDb),
    }),

    runConnectorRead: tool({
      description: `Run one read operation on a connected provider for this workspace and return a compact result. Refuses writes, unconnected providers and over-cap usage instead of pretending. Not for providers with their own tools: ${Object.entries(
        DEDICATED_TOOLS
      )
        .map(([p, t]) => `${p} → ${t[0]}`)
        .join(", ")}.`,
      inputSchema: z.object({
        providerId: z.string().describe("Connector id."),
        operationId: z
          .string()
          .describe(
            "Read operation id, e.g. list_channels, search, list_products, list_zones."
          ),
      }),
      execute: async ({ providerId, operationId }) => {
        const resolved = resolveProviderId(providerId);
        const spec = getConnectorSpec(resolved);
        if (!spec) {
          const dedicated = dedicatedToolsFor(resolved);
          if (dedicated) {
            return {
              ok: false,
              providerId: resolved,
              code: "use_dedicated_tool",
              // Name the tools in the message itself: a light model reads the error, not the field.
              error: `${resolved} is read through its own tools, not runConnectorRead. Call ${dedicated.join(" or ")} instead.`,
              tools: dedicated,
            };
          }
          return {
            ok: false,
            providerId: resolved,
            code: "unknown_provider",
            error: `No connector is registered under "${resolved}".`,
            available: CONNECTOR_SPECS.map((entry) => entry.providerId),
          };
        }
        return runConnectorOperation({
          workspaceId: organizationId,
          providerId: spec.providerId,
          operationId: operationId.trim(),
          userId: userId ?? null,
          runDb,
        });
      },
    }),

    describeConnector: tool({
      description:
        "Describe a connector from its implementation: credential setup, supported reads, how to call them, and write limits. This does not check workspace credentials. Use testConnectorConnection for live verification.",
      inputSchema: z.object({ providerId: z.string() }),
      execute: async ({ providerId }) => {
        const resolved = resolveProviderId(providerId);
        const spec = getConnectorSpec(resolved);
        const verification = {
          authenticationVerified: false,
          readOperationsVerified: false,
          writeOperationsVerified: false,
          verificationTool: isProbeable(resolved)
            ? "testConnectorConnection"
            : null,
        };
        const connectUrl = connectorSettingsHref(resolved, returnTo);

        if (spec) {
          return {
            ok: true,
            providerId: spec.providerId,
            label: spec.label,
            labelAr: spec.labelAr,
            credentialType: spec.credentialType,
            credentialHintEn: spec.credentialHintEn,
            credentialHintAr: spec.credentialHintAr,
            readOperations: spec.operations
              .filter((op) => op.kind === "read")
              .map((op) => ({
                id: op.id,
                en: op.titleEn,
                ar: op.titleAr,
                tool: "runConnectorRead",
              })),
            writeStatus: spec.writeStatus,
            blockers: spec.blockers,
            scopes: spec.scopes,
            docsUrl: spec.docsUrl,
            connectUrl,
            ...verification,
          };
        }

        const dedicated = dedicatedToolsFor(resolved);
        const provider = INTEGRATION_PROVIDERS.find(
          (entry) => entry.id === resolved
        );
        if (!dedicated || !provider) {
          return {
            ok: false,
            code: "unknown_provider",
            error: "No connector description is registered for that provider.",
            available: [
              ...CONNECTOR_SPECS.map((entry) => entry.providerId),
              ...Object.keys(DEDICATED_TOOLS),
            ],
          };
        }

        const playbook = getPlaybook(resolved);
        return {
          ok: true,
          providerId: resolved,
          label: provider.name,
          labelAr: provider.nameAr,
          credentialType: playbook?.connection ?? null,
          credentialHintEn: playbook?.credentialEn ?? null,
          credentialHintAr: playbook?.credentialAr ?? null,
          readOperations: dedicated
            .filter((name) => name !== "testConnectorConnection")
            .map((name) => ({ id: name, tool: name })),
          writeStatus:
            "A write requires its own supported tool and a separate user approval.",
          docsUrl: playbook?.docsUrl ?? null,
          connectUrl,
          ...verification,
        };
      },
    }),
  };
}
