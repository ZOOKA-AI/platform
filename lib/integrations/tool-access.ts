/**
 * Connector capabilities are semantic, not HTTP methods or model-provided flags.
 * Some reads use POST (Notion search, Google Ads SELECT); credential refresh and
 * probe bookkeeping maintain a connection without authorizing business writes.
 * A new tool must be classified here before it can reach either Chat or Agent.
 */
export const CONNECTOR_READ_TOOLS = [
  "listConnectorMatrix",
  "testConnectorConnection",
  "describeConnector",
  "runConnectorRead",
  "listVercelProjects",
  "listIntegrationCatalog",
  "getIntegrationPlaybook",
  "verifyIntegration",
  "getIntegrationConnectLink",
  "getGmailAccount",
  "searchGmail",
  "readGmailMessage",
  "listGoogleDriveFiles",
  "searchGoogleDrive",
  "readGoogleDriveFile",
  "listCalendarEvents",
  "listN8nWorkflows",
  "listGitHubRepos",
  "readGitHubFile",
  "listGitHubIssues",
  "inspectGitHubBranch",
  "inspectGitHubPullRequest",
  "listGitHubPullRequestFiles",
  "listGitHubCheckRuns",
  "listGitHubCommitStatuses",
  "readXProfile",
  "readInstagramProfile",
  "readInstagramMedia",
  "readFacebookPage",
  "readFacebookPosts",
  "readLinkedInProfile",
  "readSnapchatOverview",
  "listSnapchatCampaigns",
  "snapchatCampaignStats",
  "readTelegramAdsAccount",
  "listTelegramAds",
  "readTelegramBot",
  "readTelegramChat",
  "listEmailDomains",
  "readEmailDomain",
  "listGoogleAdsCustomers",
  "googleAdsAccountSummary",
  "runGoogleAdsQuery",
] as const;

export const CONNECTOR_WRITE_TOOLS = [
  "sendGmailMessage",
  "createCalendarEvent",
  "runN8nWorkflow",
  "createGitHubIssue",
  "commentOnGitHubIssue",
  "commitGitHubFile",
  "commitGitHubFiles",
  "createGitHubPullRequest",
  "postToX",
  "publishToInstagram",
  "publishToFacebook",
  "publishToLinkedIn",
  "sendTelegramMessage",
] as const;

const reads = new Set<string>(CONNECTOR_READ_TOOLS);
const writes = new Set<string>(CONNECTOR_WRITE_TOOLS);

/** Constructed only by the authenticated route, never from tool input. */
export interface ConnectorToolPrincipal {
  organizationId: string;
  userId: string;
  userType: string;
  workspaceRole: string;
  /** The entitlement snapshot, including authorized launch/owner grants. */
  isPaid: boolean;
  /** Server-validated Agent mode, model support and atomic quota admission. */
  agentAccessAuthorized: boolean;
}

export type ConnectorToolDenial =
  | "unauthorized"
  | "workspace_role_required"
  | "connector_tool_unclassified"
  | "paid_agent_required";

export function connectorToolDecision(
  principal: ConnectorToolPrincipal | null,
  toolName: string
): { allowed: true } | { allowed: false; code: ConnectorToolDenial } {
  if (
    !principal?.organizationId ||
    !principal.userId ||
    principal.userType !== "regular"
  ) {
    return { allowed: false, code: "unauthorized" };
  }
  // Membership was resolved by getWorkspaceContext. Fail closed if its role is
  // absent/malformed; enabling a free capability cannot manufacture membership.
  if (!["member", "admin", "owner"].includes(principal.workspaceRole)) {
    return { allowed: false, code: "workspace_role_required" };
  }
  if (reads.has(toolName)) {
    return { allowed: true };
  }
  if (!writes.has(toolName)) {
    return { allowed: false, code: "connector_tool_unclassified" };
  }
  if (!principal.isPaid || !principal.agentAccessAuthorized) {
    return { allowed: false, code: "paid_agent_required" };
  }
  // These existing external tools permit workspace members. More restrictive
  // checks within a tool and its per-call human approval remain in force.
  return { allowed: true };
}

interface ToolDefinition {
  execute?: (...args: unknown[]) => unknown;
  needsApproval?: unknown;
}

/**
 * Omit disallowed tools from the SDK registry and bind the same decision to
 * execute. Forged input/context or an approval from an older Agent turn cannot
 * widen this request's paid Agent permission. Copy the principal so later
 * mutation of a caller-owned object cannot change the captured authorization.
 */
export function restrictConnectorTools<T extends Record<string, unknown>>(
  tools: T,
  principal: ConnectorToolPrincipal | null
): Partial<T> {
  const identity = principal ? Object.freeze({ ...principal }) : null;
  const selected: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(tools)) {
    if (!connectorToolDecision(identity, name).allowed) {
      continue;
    }
    const definition = value as ToolDefinition;
    if (typeof definition?.execute !== "function") {
      continue;
    }
    const execute = definition.execute;
    selected[name] = {
      ...definition,
      // Approval is still per call; paid membership or a connection is not it.
      ...(writes.has(name) && !definition.needsApproval
        ? { needsApproval: true }
        : {}),
      execute: (...args: unknown[]) => {
        const decision = connectorToolDecision(identity, name);
        if (!decision.allowed) {
          return {
            ok: false,
            code: decision.code,
            error: "Connector changes require an authorized paid Agent run.",
          };
        }
        return execute.apply(definition, args);
      },
    };
  }
  return selected as Partial<T>;
}

/** Reject a write approval if Agent mode was switched off before resuming it. */
export function hasApprovedConnectorWriteCall(
  messages: readonly unknown[] | undefined
) {
  return (
    messages?.some((message) => {
      if (!message || typeof message !== "object") {
        return false;
      }
      const parts = (message as { parts?: unknown }).parts;
      return (
        Array.isArray(parts) &&
        parts.some((part: unknown) => {
          if (!part || typeof part !== "object") {
            return false;
          }
          const call = part as {
            type?: unknown;
            state?: unknown;
            approval?: { approved?: unknown };
          };
          return (
            typeof call.type === "string" &&
            call.type.startsWith("tool-") &&
            writes.has(call.type.slice(5)) &&
            call.state === "approval-responded" &&
            call.approval?.approved === true
          );
        })
      );
    }) ?? false
  );
}
