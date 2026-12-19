import type { Lang } from "@/lib/i18n";

/**
 * Ready-made agents a person adds in one tap, from the page or from chat.
 *
 * Every tool named here is one the worker implements (checked in tests), and `runTool` is the
 * one its "Run" button executes. Permissions start at the platform defaults: updates inside the
 * workspace go ahead, while deleting, sending messages in the user's name and spending always
 * wait for approval. A template never widens those.
 */
export interface AgentTemplate {
  id: string;
  role: string;
  icon: string;
  name: Record<Lang, string>;
  description: Record<Lang, string>;
  instructions: string;
  allowedTools: string[];
  runTool: string;
}

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: "readiness",
    role: "auditor",
    icon: "🩺",
    name: { ar: "فاحص جاهزية المساحة", en: "Workspace readiness checker" },
    description: {
      ar: "يراجع الموصلات والإعدادات ويقول إيه ناقص علشان كل حاجة تشتغل.",
      en: "Checks connectors and settings and lists what is still missing.",
    },
    instructions:
      "Check this workspace's readiness. Report what is connected, what is missing and the one next step for each gap. Never invent a status.",
    allowedTools: [
      "workspace_readiness_inspect",
      "connector_status",
      "connector_catalog",
    ],
    runTool: "workspace_readiness_inspect",
  },
  {
    id: "connector-analyst",
    role: "analyst",
    icon: "🔌",
    name: { ar: "محلل البيانات من الموصلات", en: "Connector data analyst" },
    description: {
      ar: "يقرأ من التطبيقات المربوطة (المتجر، الإعلانات، الـ CRM) ويطلع لك ملخص.",
      en: "Reads from your connected apps (store, ads, CRM) and summarises.",
    },
    instructions:
      "Read only from connectors this workspace has authorised and summarise what matters. Quote numbers exactly as the connector returned them.",
    allowedTools: [
      "connector_catalog",
      "connector_status",
      "connector_read",
      "project_document_create",
    ],
    runTool: "connector_catalog",
  },
  {
    id: "deploy-watch",
    role: "devops",
    icon: "🚀",
    name: { ar: "مراقب النشر والكود", en: "Deploy and code watcher" },
    description: {
      ar: "يتابع آخر نشر على Vercel وآخر تغييرات GitHub ويبلغك لو حاجة وقعت.",
      en: "Watches the latest Vercel deploy and GitHub changes and flags failures.",
    },
    instructions:
      "Inspect the latest deployment and the repository's recent changes. Report failures with the exact status the platform returned.",
    allowedTools: ["vercel_deployment_inspect", "github_repo_inspect"],
    runTool: "vercel_deployment_inspect",
  },
  {
    id: "media-studio",
    role: "creator",
    icon: "🎬",
    name: { ar: "استوديو الصور والفيديو", en: "Image and video studio" },
    description: {
      ar: "يعدل الصور ويشيل الخلفية ويعمل فيديو ترويجي وتعليق صوتي من ملفاتك.",
      en: "Edits images, removes backgrounds, makes promo videos and voice-overs from your files.",
    },
    instructions:
      "Work only with media stored in this workspace. Anything that calls a paid generation model waits for the owner's approval.",
    allowedTools: [
      "studio_asset_list",
      "studio_image_edit",
      "studio_background_remove",
      "studio_promo_video",
      "studio_video_render",
      "studio_narration",
    ],
    runTool: "studio_asset_list",
  },
  {
    id: "writer",
    role: "writer",
    icon: "📝",
    name: { ar: "كاتب المستندات", en: "Document writer" },
    description: {
      ar: "يكتب تقارير وخطط ومستندات مشروع ويحفظها في مساحتك.",
      en: "Writes reports, plans and project documents into your workspace.",
    },
    instructions:
      "Write clear project documents from what the workspace already holds. State what you could not verify.",
    allowedTools: ["project_document_create", "connector_read", "load_skill"],
    runTool: "project_document_create",
  },
];

export function getAgentTemplate(id: string): AgentTemplate | undefined {
  return AGENT_TEMPLATES.find((template) => template.id === id);
}

export const AGENT_TEMPLATE_IDS = AGENT_TEMPLATES.map(
  (template) => template.id
) as [string, ...string[]];
