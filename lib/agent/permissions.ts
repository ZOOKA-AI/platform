/**
 * What the agent may do, decided from what the user may do - never more.
 *
 * Rules, each enforced in code and covered by tests:
 * 1. Every tool has one action class: READ, CREATE, UPDATE, DELETE or EXECUTE.
 * 2. Agent Mode is an entitlement to run tools, not a role. It never raises the user's workspace
 *    role and never grants a platform role. A workspace owner is not a platform admin.
 * 3. Admin-scope tools exist only for users who hold a platform role (admin or super_admin)
 *    in the PlatformRole table; for everyone else they are not registered at all.
 * 4. Anything other than READ needs a human approval for that specific call (AI SDK
 *    `needsApproval`, bound to one toolCallId, single use). A connector authorization is not an
 *    approval for any other action.
 *
 * Pure module so the chat route, the UI and the unit tests share one implementation.
 */

import {
  type PlatformRoleName,
  platformRoleSatisfies,
} from "@/lib/auth/platform-role-policy";

export const AGENT_ACTIONS = [
  "READ",
  "CREATE",
  "UPDATE",
  "DELETE",
  "EXECUTE",
] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export type WorkspaceRole = "member" | "admin" | "owner";

export interface AgentPrincipal {
  userId: string;
  workspaceRole: WorkspaceRole;
  /** From the PlatformRole table only. Null for nearly every user. */
  platformRole: PlatformRoleName | null;
  /** Paid plan or launch claim: may the agent run tools at all. */
  agentEntitled: boolean;
}

export type ToolScope = "workspace" | "admin";

const ROLE_RANK: Record<WorkspaceRole, number> = {
  member: 0,
  admin: 1,
  owner: 2,
};

/** Explicit classes for tools whose names do not follow the verb convention. */
const EXPLICIT: Record<string, AgentAction> = {
  query_supabase_records: "READ",
  search_knowledge_base: "READ",
  retrieve_verified_sources: "READ",
  list_approved_n8n_workflows: "READ",
  present_structured_summary: "READ",
  create_or_update_booking: "UPDATE",
  trigger_n8n_workflow: "EXECUTE",
  mcp_client: "READ",
  searchWeb: "READ",
  readUrl: "READ",
  getWeather: "READ",
  // Creates a file in the workspace's private storage: a create, not a read.
  exportDocument: "CREATE",
  loadSkill: "READ",
  // The registered tool name (route.ts); reads an enabled skill's instructions, changes nothing.
  load_skill: "READ",
  requestSuggestions: "READ",
  // Static registry matrix: lists what exists, reads nothing from any provider.
  listConnectorMatrix: "READ",
  // Declares and updates the visible plan; reaches no provider and changes nothing.
  showTaskProgress: "READ",
  testConnectorConnection: "READ",
  runConnectorRead: "READ",
  describeConnector: "READ",
  verifyIntegration: "READ",
  googleAdsAccountSummary: "READ",
  snapchatCampaignStats: "READ",
  browserStatus: "READ",
  browserRead: "READ",
  browserScreenshot: "READ",
  browserScroll: "READ",
  browserNavigate: "EXECUTE",
  browserClick: "EXECUTE",
  browserType: "EXECUTE",
  runN8nWorkflow: "EXECUTE",
  createExecutionTask: "EXECUTE",
  generateImage: "CREATE",
  saveMemory: "CREATE",
  commitGitHubFile: "CREATE",
  postToX: "CREATE",
  sendGmailMessage: "CREATE",
  sendTelegramMessage: "CREATE",
  createDocument: "CREATE",
  updateDocument: "UPDATE",
};

/** Classify a tool by name. Unknown verbs are EXECUTE: the safe default needs approval. */
export function actionForTool(toolName: string): AgentAction {
  const explicit = EXPLICIT[toolName];
  if (explicit) {
    return explicit;
  }
  if (
    /^(list|read|get|search|describe|check|verify|test|inspect|show|find)/.test(
      toolName
    )
  ) {
    return "READ";
  }
  if (
    /^(create|add|generate|publish|post|send|commit|comment|save|upload|invite)/.test(
      toolName
    )
  ) {
    return "CREATE";
  }
  if (
    /^(update|edit|rename|set|toggle|enable|disable|move|pin|patch)/.test(
      toolName
    )
  ) {
    return "UPDATE";
  }
  if (/^(delete|remove|archive|revoke|cancel|purge)/.test(toolName)) {
    return "DELETE";
  }
  return "EXECUTE";
}

/** Minimum workspace role per action. Deleting is an admin's call, as in the settings UI. */
const MINIMUM_ROLE: Record<AgentAction, WorkspaceRole> = {
  READ: "member",
  CREATE: "member",
  UPDATE: "member",
  EXECUTE: "member",
  DELETE: "admin",
};

export type PermissionDecision =
  | { allowed: true; needsApproval: boolean }
  | {
      allowed: false;
      reason:
        | "agent_not_entitled"
        | "platform_role_required"
        | "workspace_role_required";
    };

export function decide(
  principal: AgentPrincipal,
  request: {
    action: AgentAction;
    scope?: ToolScope;
    minimumRole?: WorkspaceRole;
    /**
     * False only for writes every plan can already make on the platform's own page (creating a
     * workspace project). The workspace role and the user's approval still apply.
     */
    requiresAgentEntitlement?: boolean;
  }
): PermissionDecision {
  if (
    !principal.agentEntitled &&
    request.action !== "READ" &&
    request.requiresAgentEntitlement !== false
  ) {
    return { allowed: false, reason: "agent_not_entitled" };
  }
  if (
    request.scope === "admin" &&
    !platformRoleSatisfies(principal.platformRole, "admin")
  ) {
    return { allowed: false, reason: "platform_role_required" };
  }
  const minimum = request.minimumRole ?? MINIMUM_ROLE[request.action];
  if (ROLE_RANK[principal.workspaceRole] < ROLE_RANK[minimum]) {
    return { allowed: false, reason: "workspace_role_required" };
  }
  return { allowed: true, needsApproval: request.action !== "READ" };
}

interface ToolLike {
  execute?: unknown;
  needsApproval?: unknown;
}

/**
 * Non-READ tools that only touch this workspace's own drafts inside ZOOKA and have no effect
 * outside it (an artifact, a memory note, a queued task that has its own approval gate, the
 * sandboxed browser's navigation). Everything else that acts - sending mail, publishing, messaging
 * a person, inviting guests, running a workflow, committing code - needs a human approval.
 */
export const INTERNAL_DRAFT_TOOLS = new Set([
  "createDocument",
  "updateDocument",
  "generateImage",
  "saveMemory",
  "requestSuggestions",
  "createExecutionTask",
  "createBusinessLaunchPlan",
  "browserNavigate",
  "browserScroll",
]);

/** True when a call of this tool must wait for the user's explicit approval. */
export function requiresHumanApproval(toolName: string): boolean {
  return (
    actionForTool(toolName) !== "READ" && !INTERNAL_DRAFT_TOOLS.has(toolName)
  );
}

/**
 * Applies rule 4 to a whole tool set: any non-READ tool that would run without approval gets
 * `needsApproval: true`. A tool that already asks (or decides per input) keeps its own rule.
 * Returns the names that were tightened, for the log.
 */
export function enforceApprovals<T extends Record<string, unknown>>(
  tools: T
): { tools: T; tightened: string[] } {
  const tightened: string[] = [];
  const out: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(tools)) {
    const tool = definition as ToolLike;
    if (
      typeof tool?.execute === "function" &&
      requiresHumanApproval(name) &&
      (tool.needsApproval === undefined || tool.needsApproval === false)
    ) {
      out[name] = { ...tool, needsApproval: true };
      tightened.push(name);
    } else {
      out[name] = definition;
    }
  }
  return { tools: out as T, tightened };
}

/** "Agent mode" for the UI: full only when tools that act (not just read) are really exposed. */
export function agentModeLevel(input: {
  requested: boolean;
  /** Did the server actually authorize agent tools for this request (plan, quota, model). */
  authorized: boolean;
  toolNames: string[];
}): "off" | "limited" | "full" {
  if (!input.requested) {
    return "off";
  }
  if (!input.authorized) {
    return "limited";
  }
  const acting = input.toolNames.filter(
    (name) => actionForTool(name) !== "READ" && !INTERNAL_DRAFT_TOOLS.has(name)
  );
  return acting.length > 0 ? "full" : "limited";
}
