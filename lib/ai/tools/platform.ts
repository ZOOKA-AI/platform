import { tool } from "ai";
import { z } from "zod";

import { listActions } from "@/lib/actions/catalog";
import { CONNECTOR_STATE_LABELS } from "@/lib/agent/connector-status";
import { type AgentPrincipal, decide } from "@/lib/agent/permissions";
import {
  PLATFORM_SECTIONS,
  sectionsVisibleTo,
} from "@/lib/agent/platform-sections";
import {
  AGENT_TEMPLATE_IDS,
  AGENT_TEMPLATES,
} from "@/lib/agents/agent-templates";
import { listAgents, listApprovals } from "@/lib/agents/command-center";
import { createAgentFromTemplate } from "@/lib/agents/create-from-template";
import { listSchedules } from "@/lib/agents/schedule";
import {
  isFounderAgentPrincipal,
  platformRoleSatisfies,
} from "@/lib/auth/platform-role-policy";
import { getAdminOverview, getWorkspaceBilling } from "@/lib/db/queries";
import { listWorkspaceSkills } from "@/lib/db/skills";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { isGoogleDriveConfigured } from "@/lib/integrations/google-drive/server";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { createProject, listProjects } from "@/lib/projects/store";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";

/**
 * Read tools for the platform's own sections, scoped to the caller.
 *
 * Every tool reads with the caller's workspace id and returns only display fields: no
 * instructions, secrets, tokens, emails of other members or lead data. The one write,
 * createWorkspaceProject, waits for the user's approval; for every other change
 * `readPlatformSections` tells the model which page the user opens, so the agent never claims to
 * have changed a setting it cannot change.
 *
 * The admin tool is only registered for a user holding a platform role, and it re-checks the role
 * on every call, so a member cannot reach it even with a crafted tool call.
 */

const LIST_LIMIT = 25;

function pick<T extends Record<string, unknown>>(row: T, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const value = row[key];
    if (value === null || value === undefined) {
      continue;
    }
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}

function failure(error: unknown) {
  return {
    ok: false as const,
    code: "read_failed",
    error:
      error instanceof Error ? error.message.slice(0, 200) : "The read failed.",
  };
}

export function createPlatformTools(
  principal: AgentPrincipal & { organizationId: string }
) {
  const { organizationId, userId } = principal;
  const isPlatformAdmin = platformRoleSatisfies(
    principal.platformRole,
    "admin"
  );
  const scoped = <T>(work: () => Promise<T>) =>
    runInTenantPhase({ organizationId, userId }, work);

  const tools = {
    readPlatformSections: tool({
      description:
        "List the ZOOKA-AI platform sections this user can open: Arabic and English name, the real page path, which agent tools read or act on it, which actions (READ, CREATE, UPDATE, DELETE, EXECUTE) the agent can perform there, and what must be done on the page itself. Use it before claiming you can control a section.",
      inputSchema: z.object({}),
      execute: async () => {
        const visible = sectionsVisibleTo({
          workspaceRole: principal.workspaceRole,
          isPlatformAdmin,
        });
        return {
          ok: true,
          role: {
            workspace: principal.workspaceRole,
            platform: principal.platformRole ?? "none",
          },
          agentEntitled: principal.agentEntitled,
          hiddenSections: PLATFORM_SECTIONS.length - visible.length,
          sections: visible.map((section) => ({
            id: section.id,
            ar: section.ar,
            en: section.en,
            path: section.path,
            agentTools: section.agentTools,
            agentActions: section.agentActions,
            ...(section.uiOnly ? { onPageOnly: section.uiOnly } : {}),
          })),
        };
      },
    }),

    readAccountSummary: tool({
      description:
        "Read the signed-in user's own account context: workspace role, platform role, plan, and whether agent mode and integrations are allowed. No email, password or payment data.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const entitlements = await getWorkspaceEntitlements(
            organizationId,
            scoped
          );
          const founderVerified = isFounderAgentPrincipal(
            principal,
            process.env.ZOOKA_FOUNDER_USER_ID,
            process.env.ZOOKA_FOUNDER_WORKSPACE_ID
          );
          return {
            ok: true,
            workspaceRole: principal.workspaceRole,
            platformRole: principal.platformRole ?? "none",
            plan: entitlements.plan,
            ...(founderVerified
              ? {
                  ownerAgent: {
                    mode: "OWNER_AUTONOMOUS_AGENT",
                    agentAccessAuthorized: principal.agentEntitled,
                  },
                }
              : {}),
            canUseAgentMode: entitlements.canUseAgentMode,
            canConnectIntegrations: entitlements.canConnectIntegrations,
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    readWorkspaceUsage: tool({
      description:
        "Read this workspace's real plan limits and usage this period: messages, agent runs and web searches, used vs allowed. Use it to explain a limit message instead of guessing.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const [billing, entitlements] = await Promise.all([
            scoped(() => getWorkspaceBilling(organizationId)),
            getWorkspaceEntitlements(organizationId, scoped),
          ]);
          const plan = workspacePlans[entitlements.plan];
          return {
            ok: true,
            plan: entitlements.plan,
            subscriptionStatus: billing.subscription?.status ?? "none",
            messages: {
              used: billing.usage.messages,
              limit: plan.monthlyMessages,
            },
            agentRuns: {
              used: billing.usage.agentRuns,
              limit: entitlements.canUseAgentMode ? plan.monthlyAgentRuns : 0,
            },
            webSearches: {
              used: billing.usage.webSearches,
              limit: plan.monthlyWebSearches,
            },
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    listWorkspaceAgents: tool({
      description:
        "List this workspace's agents with name, role, status, environment, model and last-seen time. Instructions and keys are not returned.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const rows = await scoped(() => listAgents(organizationId));
          return {
            ok: true,
            count: rows.length,
            agents: rows
              .slice(0, LIST_LIMIT)
              .map((row) =>
                pick(row as Record<string, unknown>, [
                  "id",
                  "slug",
                  "displayName",
                  "role",
                  "status",
                  "environment",
                  "modelProvider",
                  "modelId",
                  "lastSeenAt",
                ])
              ),
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    listWorkspaceSkills: tool({
      description:
        "List this workspace's enabled skills with names and descriptions.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const rows = (
            await scoped(() => listWorkspaceSkills(organizationId))
          ).filter((skill) => skill.enabled);
          return {
            ok: true,
            count: rows.length,
            skills: rows
              .slice(0, LIST_LIMIT)
              .map((row) =>
                pick(row as Record<string, unknown>, [
                  "id",
                  "name",
                  "description",
                  "enabled",
                  "updatedAt",
                ])
              ),
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    listScheduledTasks: tool({
      description:
        "List this workspace's scheduled tasks: title, cron expression, timezone, enabled, next and last run.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const rows = await scoped(() =>
            listSchedules(organizationId, LIST_LIMIT)
          );
          return {
            ok: true,
            count: rows.length,
            schedules: rows.map((row) =>
              pick(row as unknown as Record<string, unknown>, [
                "id",
                "title",
                "tool",
                "cronExpression",
                "timezone",
                "enabled",
                "nextRunAt",
                "lastRunAt",
              ])
            ),
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    listWorkspaceProjects: tool({
      description:
        "List this workspace's projects with name, status and dates.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const rows = await scoped(() =>
            listProjects(organizationId, LIST_LIMIT)
          );
          return {
            ok: true,
            count: rows.length,
            projects: rows.map((row) =>
              pick(row as Record<string, unknown>, [
                "id",
                "name",
                "status",
                "summary",
                "createdAt",
                "updatedAt",
              ])
            ),
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    // The first write the agent can perform on a platform section. It waits for the user's
    // approval of this exact call (needsApproval), it applies the same rule as the Projects page
    // (owner or admin of the workspace, POST /api/workspace/projects), and the role is checked
    // again when it runs, after the approval, not only when the tool list was built.
    createWorkspaceProject: tool({
      description:
        "Create a project in this workspace (the same as the Projects page). The user is asked to approve the call first. Returns the new project's id; never claim the project exists unless this returns ok with an id.",
      inputSchema: z.object({
        name: z.string().trim().min(2).max(200),
        summary: z.string().trim().max(2000).optional(),
      }),
      needsApproval: true,
      execute: async ({ name, summary }) => {
        // Same gate as POST /api/workspace/projects: owner or admin on any plan. Agent mode is a
        // paid allowance for connectors and long runs; it never gated creating a project.
        const decision = decide(principal, {
          action: "CREATE",
          minimumRole: "admin",
          requiresAgentEntitlement: false,
        });
        if (!decision.allowed) {
          return {
            ok: false as const,
            code: "permission_denied",
            state: "PERMISSION_DENIED",
            error:
              decision.reason === "workspace_role_required"
                ? "إنشاء المشاريع متاح لمالك مساحة العمل أو مديرها فقط."
                : "وضع الوكيل غير متاح لهذه الخطة.",
          };
        }
        try {
          const created = await scoped(() =>
            createProject({
              organizationId,
              name,
              summary: summary ?? null,
              createdBy: userId.slice(0, 64),
            })
          );
          if (!created.ok) {
            return {
              ok: false as const,
              code: created.error,
              error:
                created.error === "name_taken"
                  ? "يوجد مشروع بنفس الاسم في مساحة العمل."
                  : "اسم المشروع غير صالح.",
            };
          }
          return {
            ok: true as const,
            project: pick(
              created.project as unknown as Record<string, unknown>,
              ["id", "name", "status", "createdAt"]
            ),
            openAt: "/workspace/projects",
          };
        } catch (error) {
          return { ...failure(error), code: "create_failed" };
        }
      },
    }),

    // "Make me an agent that does X": the model picks the closest ready-made agent, which comes
    // with the right tools and instructions. Owner or admin only, checked when it runs. Adding an
    // agent changes nothing outside ZOOKA and can be disabled on the Agents page; the agent's own
    // deletes, messages in the user's name and spending still wait for approval.
    createWorkspaceAgent: tool({
      description: `Add a ready-made agent to this workspace when the user asks for an agent that does something. Pick the template that fits best: ${AGENT_TEMPLATES.map(
        (template) => `${template.id} (${template.description.en})`
      ).join(
        "; "
      )}. If none fits, say which of these is closest and what it cannot do, instead of creating one. Returns the agent's id and the Agents page, where the user presses Run; never claim it ran anything.`,
      inputSchema: z.object({
        templateId: z.enum(AGENT_TEMPLATE_IDS),
        displayName: z.string().trim().min(2).max(120).optional(),
      }),
      // Like creating a project, adding an agent changes the workspace, so the user approves the
      // exact call first (one tap in chat).
      needsApproval: true,
      execute: async ({ templateId, displayName }) => {
        const decision = decide(principal, {
          action: "CREATE",
          minimumRole: "admin",
          requiresAgentEntitlement: false,
        });
        if (!decision.allowed) {
          return {
            ok: false as const,
            code: "permission_denied",
            state: "PERMISSION_DENIED",
            error: "إضافة الوكلاء متاحة لمالك مساحة العمل أو مديرها فقط.",
          };
        }
        try {
          const created = await scoped(() =>
            createAgentFromTemplate({ organizationId, templateId, displayName })
          );
          if (!created.ok) {
            return {
              ok: false as const,
              code: created.error,
              error: "لم يتم إنشاء الوكيل.",
            };
          }
          return {
            ok: true as const,
            agent: created.agent,
            runTool: created.runTool,
            openAt: "/workspace/agents",
          };
        } catch (error) {
          return { ...failure(error), code: "create_failed" };
        }
      },
    }),

    listActionCatalog: tool({
      description:
        "List the ready-made action templates (id, category, title) this platform publishes.",
      inputSchema: z.object({}),
      execute: async () => {
        const actions = listActions();
        return {
          ok: true,
          count: actions.length,
          actions: actions
            .slice(0, 40)
            .map((action) =>
              pick(action as unknown as Record<string, unknown>, [
                "id",
                "category",
                "title",
                "titleAr",
                "executable",
              ])
            ),
        };
      },
    }),

    listPendingApprovals: tool({
      description:
        "List approvals waiting for a human decision in this workspace's command center (id, action, created).",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const rows = await scoped(() =>
            listApprovals(organizationId, {
              status: "pending",
              limit: LIST_LIMIT,
            })
          );
          return {
            ok: true,
            count: rows.length,
            approvals: rows.map((row) =>
              pick(row as Record<string, unknown>, [
                "id",
                "taskId",
                "action",
                "status",
                "riskLevel",
                "createdAt",
                "expiresAt",
              ])
            ),
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),

    readIntegrationHealth: tool({
      description:
        "Read which integrations have a stored credential (CONNECTED) and which need re-authorization, without calling the providers. A CONNECTED here is not proof: call testConnectorConnection for a live VERIFIED result.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const status = await getLiveIntegrationStatus(organizationId, {
            googleConfigured: isGoogleDriveConfigured(),
            runDb: scoped,
          });
          return {
            ok: true,
            connected: [...status.connected].sort(),
            needsReconnect: [...status.needsReconnect].sort(),
            note: `${CONNECTOR_STATE_LABELS.CONNECTED.en}: a credential is stored; only testConnectorConnection can return VERIFIED.`,
          };
        } catch (error) {
          return failure(error);
        }
      },
    }),
  };

  if (!isPlatformAdmin) {
    return tools;
  }

  return {
    ...tools,
    readAdminOverview: tool({
      description:
        "Platform admins only: read the admin overview counts (members, chats, messages, billing) for the current workspace. Read-only; admin changes are never available to the agent.",
      inputSchema: z.object({}),
      execute: async () => {
        // Re-checked per call: registration alone is not the authorization.
        const decision = decide(principal, { action: "READ", scope: "admin" });
        if (!decision.allowed) {
          return {
            ok: false,
            code: "permission_denied",
            state: "PERMISSION_DENIED",
            error: decision.reason,
          };
        }
        try {
          const overview = await scoped(() => getAdminOverview(organizationId));
          return { ok: true, overview };
        } catch (error) {
          return failure(error);
        }
      },
    }),
  };
}
