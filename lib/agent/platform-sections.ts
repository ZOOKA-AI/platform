import type { AgentAction } from "@/lib/agent/permissions";

/**
 * The platform's sections as the agent sees them: the real route (from the sidebar), the backend
 * that serves it, which agent tools read it, and who may open it.
 *
 * `agentActions` lists only what the agent can do here today through a registered tool. A
 * section whose actions are only available in its own page says so (`uiOnly`), so the agent
 * points the user to the page instead of claiming it changed something.
 */
export type SectionAccess = "member" | "workspace_admin" | "platform_admin";

export interface PlatformSection {
  id: string;
  ar: string;
  en: string;
  path: string;
  /** API routes behind the page, verified to exist in this repository. */
  api: string[];
  agentTools: string[];
  agentActions: AgentAction[];
  access: SectionAccess;
  uiOnly?: string;
}

export const PLATFORM_SECTIONS: PlatformSection[] = [
  {
    id: "home",
    ar: "الرئيسية",
    en: "Home",
    path: "/workspace/home",
    api: ["/api/workspace"],
    agentTools: ["readWorkspaceUsage"],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "chat",
    ar: "الدردشة والنماذج",
    en: "Chat and models",
    path: "/",
    api: ["/api/chat", "/api/models"],
    agentTools: [],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "live_browser",
    ar: "المتصفح المباشر",
    en: "Live browser",
    path: "/workspace/live-browser",
    api: ["/api/workspace/browser"],
    agentTools: [
      "browserStatus",
      "browserNavigate",
      "browserRead",
      "browserScreenshot",
      "browserClick",
      "browserType",
      "browserScroll",
    ],
    agentActions: ["READ", "EXECUTE"],
    access: "member",
  },
  {
    id: "mail",
    ar: "بريد ZOOKA",
    en: "ZOOKA Mail",
    path: "/workspace/mail",
    api: ["/api/integrations/google-drive"],
    agentTools: ["searchGmail", "readGmailMessage", "sendGmailMessage"],
    agentActions: ["READ", "CREATE"],
    access: "member",
  },
  {
    id: "personal_agent",
    ar: "الوكيل الشخصي",
    en: "Operations agent",
    path: "/workspace/agent",
    api: ["/api/agent", "/api/agent/commands"],
    agentTools: [
      "createExecutionTask",
      "getExecutionStatus",
      "listExecutionTasks",
    ],
    agentActions: ["READ", "EXECUTE"],
    access: "member",
  },
  {
    id: "commander",
    ar: "القائد",
    en: "Commander",
    path: "/workspace/commander",
    api: ["/api/agents/tasks", "/api/agents/approvals", "/api/agents/queue"],
    agentTools: [
      "listExecutionTasks",
      "getExecutionStatus",
      "listPendingApprovals",
    ],
    agentActions: ["READ", "EXECUTE"],
    access: "member",
  },
  {
    id: "agents",
    ar: "الوكلاء",
    en: "Agents",
    path: "/workspace/agents",
    api: ["/api/agents/registry"],
    agentTools: ["listWorkspaceAgents", "createWorkspaceAgent"],
    agentActions: ["READ", "CREATE"],
    access: "member",
    uiOnly:
      "The chat can add a ready-made agent; editing, running or disabling one is done on the Agents page.",
  },
  {
    id: "skills",
    ar: "المهارات",
    en: "Skills",
    path: "/workspace/skills",
    api: ["/api/workspace/skills"],
    agentTools: ["listWorkspaceSkills", "loadSkill"],
    agentActions: ["READ"],
    access: "member",
    uiOnly: "Creating or editing a skill is done on the Skills page.",
  },
  {
    id: "schedules",
    ar: "المهام المجدولة",
    en: "Scheduled tasks",
    path: "/workspace/schedules",
    api: ["/api/agents/schedules"],
    agentTools: ["listScheduledTasks"],
    agentActions: ["READ"],
    access: "member",
    uiOnly:
      "Creating or pausing a schedule is done on the Scheduled tasks page.",
  },
  {
    id: "projects",
    ar: "المشاريع",
    en: "Projects",
    path: "/workspace/projects",
    api: ["/api/workspace/projects", "/api/projects"],
    agentTools: ["listWorkspaceProjects", "createWorkspaceProject"],
    agentActions: ["READ", "CREATE"],
    access: "member",
    uiOnly:
      "Creating needs the user's approval and a workspace owner or admin; renaming and deleting are done on the Projects page.",
  },
  {
    id: "actions",
    ar: "الإجراءات الجاهزة",
    en: "Action catalog",
    path: "/workspace/actions",
    api: ["/api/actions"],
    agentTools: ["listActionCatalog"],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "security",
    ar: "الأمان",
    en: "Security",
    path: "/workspace/security",
    api: ["/api/workspace/secrets"],
    agentTools: [],
    agentActions: [],
    access: "workspace_admin",
    uiOnly:
      "Secrets are never readable by the agent; manage them on the Security page.",
  },
  {
    id: "launch",
    ar: "إطلاق النشاط",
    en: "Business launch",
    path: "/workspace/launch",
    api: ["/api/agents/launch"],
    agentTools: ["createBusinessLaunchPlan", "readBusinessLaunchPlan"],
    agentActions: ["READ", "CREATE"],
    access: "member",
  },
  {
    id: "zooka_studio",
    ar: "Zooka Studio",
    en: "Zooka Studio",
    path: "/studio",
    api: ["/api/studio"],
    agentTools: ["generateImage"],
    agentActions: ["CREATE"],
    access: "member",
  },
  {
    id: "creative_studio",
    ar: "الاستوديو الإبداعي",
    en: "Creative studio",
    path: "/dashboard/studio",
    api: ["/api/studio", "/api/media-engine"],
    agentTools: ["generateImage"],
    agentActions: ["CREATE"],
    access: "member",
  },
  {
    id: "work_assistant",
    ar: "مساعد العمل",
    en: "Work assistant",
    path: "/?mode=work",
    api: ["/api/chat"],
    agentTools: [],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "integrations",
    ar: "التكاملات",
    en: "Integrations",
    path: "/settings/integrations",
    api: ["/api/integrations/status", "/api/integrations/[provider]/probe"],
    agentTools: [
      "listIntegrationCatalog",
      "testConnectorConnection",
      "describeConnector",
      "getIntegrationConnectLink",
    ],
    agentActions: ["READ"],
    access: "member",
    uiOnly:
      "Connecting or disconnecting is done through the provider's own consent screen.",
  },
  {
    id: "explore",
    ar: "اكتشف المنصة",
    en: "Explore platform",
    path: "/explore",
    api: [],
    agentTools: ["readPlatformSections"],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "readiness",
    ar: "الجاهزية والحدود",
    en: "Readiness and limits",
    path: "/platform-readiness",
    api: [],
    agentTools: ["readWorkspaceUsage"],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "chats_content",
    ar: "المحادثات والمحتوى",
    en: "Chats and content",
    path: "/",
    api: ["/api/history", "/api/document"],
    agentTools: [],
    agentActions: [],
    access: "member",
    uiOnly: "Chat history is managed from the sidebar.",
  },
  {
    id: "workspace_settings",
    ar: "إعدادات مساحة العمل",
    en: "Workspace settings",
    path: "/workspace",
    api: ["/api/workspace"],
    agentTools: ["readAccountSummary"],
    agentActions: ["READ"],
    access: "workspace_admin",
    uiOnly:
      "Members, invitations and roles are changed on the Workspace settings page only.",
  },
  {
    id: "billing",
    ar: "الباقة والاستخدام",
    en: "Plan and usage",
    path: "/workspace/billing",
    api: ["/api/billing"],
    agentTools: ["readWorkspaceUsage"],
    agentActions: ["READ"],
    access: "member",
    uiOnly:
      "Plan changes and payments happen on the billing page; the agent never spends.",
  },
  {
    id: "usage",
    ar: "الاستخدام والحدود",
    en: "Usage and limits",
    path: "/settings/usage",
    api: ["/api/billing"],
    agentTools: ["readWorkspaceUsage"],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "leads",
    ar: "الليدز",
    en: "Leads",
    path: "/settings/leads",
    api: ["/api/leads"],
    agentTools: [],
    agentActions: [],
    access: "member",
    uiOnly: "Leads hold personal data and are read on the Leads page only.",
  },
  {
    id: "account",
    ar: "الحساب",
    en: "Account",
    path: "/settings/account",
    api: ["/api/account"],
    agentTools: ["readAccountSummary"],
    agentActions: ["READ"],
    access: "member",
    uiOnly:
      "Password, email and deletion are changed on the Account page only.",
  },
  {
    id: "settings",
    ar: "الإعدادات",
    en: "All settings",
    path: "/settings",
    api: [],
    agentTools: ["readAccountSummary"],
    agentActions: ["READ"],
    access: "member",
  },
  {
    id: "support",
    ar: "مركز الدعم",
    en: "Support center",
    path: "/support",
    api: [],
    agentTools: [],
    agentActions: [],
    access: "member",
    uiOnly: "Support requests are sent from the Support page.",
  },
  {
    id: "tv",
    ar: "ZOOKA-AI TV",
    en: "ZOOKA-AI TV",
    path: "/tv",
    api: [],
    agentTools: [],
    agentActions: [],
    access: "member",
  },
  {
    id: "social",
    ar: "حساباتنا الرسمية",
    en: "Official accounts",
    path: "/social",
    api: [],
    agentTools: [],
    agentActions: [],
    access: "member",
  },
  {
    id: "n8n",
    ar: "إدارة n8n · للقراءة فقط",
    en: "n8n admin · read-only",
    path: "/workspace/admin/n8n",
    api: ["/api/integrations/n8n/admin/overview"],
    agentTools: [
      "testConnectorConnection",
      "listN8nWorkflows",
      "list_approved_n8n_workflows",
      "trigger_n8n_workflow",
    ],
    agentActions: ["READ", "EXECUTE"],
    access: "workspace_admin",
  },
  {
    id: "admin",
    ar: "لوحة الإدارة",
    en: "Admin panel",
    path: "/admin",
    api: ["/api/admin/overview", "/api/admin/users"],
    agentTools: ["readAdminOverview"],
    agentActions: ["READ"],
    access: "platform_admin",
    uiOnly:
      "Admin changes (users, roles, migrations, backups) are never available to the agent.",
  },
];

export function sectionsVisibleTo(input: {
  workspaceRole: "member" | "admin" | "owner";
  isPlatformAdmin: boolean;
}) {
  return PLATFORM_SECTIONS.filter((section) => {
    if (section.access === "platform_admin") {
      return input.isPlatformAdmin;
    }
    if (section.access === "workspace_admin") {
      return input.workspaceRole !== "member";
    }
    return true;
  });
}
