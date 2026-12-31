import type { LucideIcon } from "lucide-react";
import {
  AudioLines,
  Bell,
  Bot,
  Braces,
  BriefcaseBusiness,
  Cable,
  CalendarClock,
  Clapperboard,
  CreditCard,
  FileText,
  Globe,
  House,
  LifeBuoy,
  Mail,
  MessageSquareText,
  Palette,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Tv,
  UserRound,
  Users,
  Workflow,
} from "lucide-react";

type NavigationSection =
  | "chat"
  | "skills"
  | "agents"
  | "integrations"
  | "studio"
  | "projects"
  | "automation"
  | "usage"
  | "settings"
  | "admin";

interface NavigationItem {
  id: string;
  href: string;
  icon: LucideIcon;
  labelAr: string;
  labelEn: string;
  workspaceOnly: boolean;
  section: NavigationSection;
  capability?: boolean;
  platformAdminOnly?: boolean;
  workspaceAdminOnly?: boolean;
  /** Old pinned tools and bookmarks resolve to this entry without a second menu item. */
  legacy?: { id: string; href: string };
}

export type WorkspaceNavigationRole =
  "owner" | "admin" | "member" | null | undefined;

export const navigationSections: {
  id: NavigationSection;
  icon: LucideIcon;
  labelAr: string;
  labelEn: string;
}[] = [
  { id: "chat", icon: MessageSquareText, labelAr: "المحادثة", labelEn: "Chat" },
  { id: "skills", icon: Sparkles, labelAr: "المهارات", labelEn: "Skills" },
  { id: "agents", icon: Bot, labelAr: "الوكلاء", labelEn: "Agents" },
  {
    id: "integrations",
    icon: Cable,
    labelAr: "التكاملات",
    labelEn: "Integrations",
  },
  { id: "studio", icon: Palette, labelAr: "الاستوديو", labelEn: "Studio" },
  {
    id: "projects",
    icon: BriefcaseBusiness,
    labelAr: "المشاريع",
    labelEn: "Projects",
  },
  {
    id: "automation",
    icon: CalendarClock,
    labelAr: "الأتمتة",
    labelEn: "Automation",
  },
  {
    id: "usage",
    icon: CreditCard,
    labelAr: "الاستهلاك والباقة",
    labelEn: "Usage and plan",
  },
  { id: "settings", icon: Settings, labelAr: "الإعدادات", labelEn: "Settings" },
  {
    id: "admin",
    icon: ShieldCheck,
    labelAr: "الإدارة",
    labelEn: "Administration",
  },
];

export const workspaceNavigation: NavigationItem[] = [
  {
    id: "home",
    href: "/workspace/home",
    icon: House,
    labelAr: "الرئيسية",
    labelEn: "Home",
    workspaceOnly: true,
    section: "chat",
  },
  {
    id: "chat",
    href: "/",
    icon: MessageSquareText,
    labelAr: "الدردشة والنماذج",
    labelEn: "Chat and models",
    workspaceOnly: true,
    section: "chat",
  },
  {
    id: "agents",
    href: "/workspace/agents",
    icon: Bot,
    labelAr: "الوكلاء",
    labelEn: "Agents",
    workspaceOnly: true,
    section: "agents",
    capability: true,
  },
  {
    id: "studio",
    href: "/studio",
    icon: Palette,
    labelAr: "الاستوديو",
    labelEn: "Studio",
    workspaceOnly: true,
    section: "studio",
    capability: true,
  },
  {
    id: "workspace-studio",
    href: "/workspace/studio",
    icon: Palette,
    labelAr: "لوحة تحكم الاستوديو",
    labelEn: "Studio console",
    workspaceOnly: true,
    section: "studio",
  },
  {
    id: "integrations",
    href: "/settings/integrations",
    legacy: { id: "integrations-hub", href: "/workspace/integrations" },
    icon: Cable,
    labelAr: "التكاملات",
    labelEn: "Integrations",
    workspaceOnly: true,
    section: "integrations",
    capability: true,
  },
  {
    id: "workspace-usage",
    href: "/workspace/usage",
    icon: CreditCard,
    labelAr: "استهلاك مساحة العمل",
    labelEn: "Workspace usage",
    workspaceOnly: true,
    section: "usage",
  },
  {
    id: "channels",
    href: "/settings/channels",
    icon: Bell,
    labelAr: "قنوات التواصل",
    labelEn: "Channels",
    workspaceOnly: true,
    section: "integrations",
  },
  {
    id: "mcp",
    href: "/settings/mcp",
    icon: Cable,
    labelAr: "ربط MCP",
    labelEn: "MCP connection",
    workspaceOnly: true,
    section: "integrations",
  },
  {
    id: "agent-commands",
    href: "/workspace/agent/commands",
    icon: Bot,
    labelAr: "أوامر الوكلاء",
    labelEn: "Agent commands",
    workspaceOnly: true,
    section: "agents",
  },
  {
    id: "growth-admin",
    href: "/workspace/admin/growth",
    icon: ShieldCheck,
    labelAr: "إدارة النمو",
    labelEn: "Growth admin",
    workspaceOnly: true,
    section: "admin",
    platformAdminOnly: true,
  },
  {
    id: "base44",
    href: "/workspace/base44",
    icon: ShieldCheck,
    labelAr: "Base44 (العلامة البيضاء)",
    labelEn: "Base44 white label",
    workspaceOnly: true,
    section: "admin",
    platformAdminOnly: true,
  },
  {
    id: "projects",
    href: "/workspace/projects",
    icon: BriefcaseBusiness,
    labelAr: "المشاريع",
    labelEn: "Projects",
    workspaceOnly: true,
    section: "projects",
    capability: true,
  },
  {
    id: "documents",
    href: "/workspace/documents",
    icon: FileText,
    labelAr: "المستندات",
    labelEn: "Documents",
    workspaceOnly: true,
    section: "projects",
    capability: true,
  },
  {
    id: "quotes",
    href: "/workspace/quotes",
    icon: FileText,
    labelAr: "عروض الأسعار",
    labelEn: "Quotes",
    workspaceOnly: true,
    section: "projects",
  },
  {
    id: "schedules",
    href: "/workspace/schedules",
    icon: CalendarClock,
    labelAr: "المهام المجدولة",
    labelEn: "Scheduled tasks",
    workspaceOnly: true,
    section: "automation",
    capability: true,
  },
  {
    id: "browser",
    href: "/workspace/browser",
    icon: Globe,
    labelAr: "المتصفح",
    labelEn: "Browser",
    workspaceOnly: true,
    section: "automation",
    capability: true,
  },
  {
    id: "usage",
    href: "/settings/usage",
    icon: CreditCard,
    labelAr: "الاستخدام والحدود",
    labelEn: "Usage and limits",
    workspaceOnly: true,
    section: "usage",
    capability: true,
  },
  {
    id: "settings",
    href: "/settings",
    icon: Settings,
    labelAr: "كل الإعدادات",
    labelEn: "All settings",
    workspaceOnly: true,
    section: "settings",
    capability: true,
  },
  {
    id: "notifications",
    href: "/settings#notifications",
    icon: Bell,
    labelAr: "الإشعارات · تبويب المحادثة",
    labelEn: "Notifications · Chat tab",
    workspaceOnly: true,
    section: "settings",
  },
  {
    id: "admin-center",
    href: "/admin",
    icon: ShieldCheck,
    labelAr: "مركز إدارة المنصة",
    labelEn: "Platform admin center",
    workspaceOnly: true,
    section: "admin",
    platformAdminOnly: true,
  },
  {
    id: "n8n-admin",
    href: "/workspace/admin/n8n",
    legacy: { id: "automations", href: "/workspace/automations" },
    icon: Cable,
    labelAr: "إدارة n8n · للقراءة فقط",
    labelEn: "n8n admin · read-only",
    workspaceOnly: true,
    section: "admin",
    capability: true,
    workspaceAdminOnly: true,
  },
  {
    id: "agent-browser-planner",
    href: "/workspace/agent-browser-planner",
    icon: Globe,
    labelAr: "متصفح الوكيل وخطة العمل",
    labelEn: "Agent browser and plan",
    workspaceOnly: true,
    section: "agents",
  },
  {
    id: "live",
    href: "/workspace/live",
    icon: AudioLines,
    labelAr: "الصوت والجلسات",
    labelEn: "Voice and sessions",
    workspaceOnly: true,
    section: "chat",
  },
  {
    id: "app-builder",
    href: "/workspace/app-builder",
    icon: Braces,
    labelAr: "منشئ المواقع",
    labelEn: "Web builder",
    workspaceOnly: true,
    section: "studio",
  },
  {
    id: "video",
    href: "/workspace/video",
    icon: Clapperboard,
    labelAr: "صناعة الفيديو",
    labelEn: "Video editor",
    workspaceOnly: true,
    section: "studio",
  },
  {
    id: "n8n-automation",
    href: "/workspace/n8n-automation",
    icon: Workflow,
    labelAr: "خريطة أتمتة n8n",
    labelEn: "n8n workflow map",
    workspaceOnly: true,
    section: "automation",
    workspaceAdminOnly: true,
  },
  {
    id: "live-browser",
    href: "/workspace/live-browser",
    icon: Cable,
    labelAr: "المتصفح المباشر",
    labelEn: "Live browser",
    workspaceOnly: true,
    section: "automation",
  },
  {
    id: "mail",
    href: "/workspace/mail",
    icon: Mail,
    labelAr: "بريد ZOOKA · معاينة",
    labelEn: "ZOOKA Mail · Review",
    workspaceOnly: true,
    section: "integrations",
  },
  {
    id: "operations-agent",
    href: "/workspace/agent",
    icon: Bot,
    labelAr: "الوكيل التنفيذي",
    labelEn: "Operations agent",
    workspaceOnly: true,
    section: "agents",
  },
  {
    id: "commander",
    href: "/workspace/commander",
    icon: Bot,
    labelAr: "القائد",
    labelEn: "Commander",
    workspaceOnly: true,
    section: "agents",
  },
  {
    id: "skills",
    href: "/workspace/skills",
    icon: Sparkles,
    labelAr: "المهارات",
    labelEn: "Skills",
    workspaceOnly: true,
    section: "skills",
  },
  {
    id: "actions",
    href: "/workspace/actions",
    icon: Bot,
    labelAr: "الإجراءات الجاهزة",
    labelEn: "Action catalog",
    workspaceOnly: true,
    section: "skills",
  },
  {
    id: "security",
    href: "/workspace/security",
    icon: ShieldCheck,
    labelAr: "الأمان",
    labelEn: "Security",
    workspaceOnly: true,
    section: "settings",
  },
  {
    id: "launch",
    href: "/workspace/launch",
    icon: BriefcaseBusiness,
    labelAr: "إطلاق النشاط",
    labelEn: "Business launch",
    workspaceOnly: true,
    section: "agents",
  },
  {
    id: "media-studio",
    href: "/dashboard/studio",
    icon: FileText,
    labelAr: "استوديو الوسائط · تجريبي",
    labelEn: "Media studio · Preview",
    workspaceOnly: true,
    section: "studio",
  },
  {
    id: "work-assistant",
    href: "/?mode=work",
    icon: BriefcaseBusiness,
    labelAr: "مساعد العمل",
    labelEn: "Work assistant",
    workspaceOnly: true,
    section: "chat",
  },
  {
    id: "explore",
    href: "/explore",
    icon: BriefcaseBusiness,
    labelAr: "اكتشف المنصة",
    labelEn: "Explore platform",
    workspaceOnly: true,
    section: "chat",
  },
  {
    id: "platform-readiness",
    href: "/platform-readiness",
    icon: Settings,
    labelAr: "الجاهزية والحدود",
    labelEn: "Readiness and limits",
    workspaceOnly: true,
    section: "admin",
  },
  {
    id: "workspace-settings",
    href: "/workspace",
    icon: Settings,
    labelAr: "إعدادات مساحة العمل",
    labelEn: "Workspace settings",
    workspaceOnly: true,
    section: "settings",
  },
  {
    id: "plan",
    href: "/workspace/billing",
    icon: CreditCard,
    labelAr: "الباقة والاستخدام",
    labelEn: "Plan and usage",
    workspaceOnly: true,
    section: "usage",
  },
  {
    id: "rewards",
    href: "/workspace/rewards",
    icon: Sparkles,
    labelAr: "المكافآت والإحالات",
    labelEn: "Rewards and referrals",
    workspaceOnly: true,
    section: "usage",
  },
  {
    id: "leads",
    href: "/settings/leads",
    icon: Users,
    labelAr: "الليدز",
    labelEn: "Leads",
    workspaceOnly: true,
    section: "projects",
  },
  {
    id: "account",
    href: "/settings/account",
    icon: UserRound,
    labelAr: "الحساب",
    labelEn: "Account",
    workspaceOnly: true,
    section: "settings",
  },
  {
    id: "support",
    href: "/support",
    icon: LifeBuoy,
    labelAr: "مركز الدعم",
    labelEn: "Support center",
    workspaceOnly: true,
    section: "settings",
  },
  {
    id: "changelog",
    href: "/changelog",
    icon: FileText,
    labelAr: "ما الجديد",
    labelEn: "What's new",
    workspaceOnly: true,
    section: "settings",
  },
  {
    id: "tv",
    href: "/tv",
    icon: Tv,
    labelAr: "ZOOKA-AI TV",
    labelEn: "ZOOKA-AI TV",
    workspaceOnly: true,
    section: "studio",
  },
  {
    id: "social",
    href: "/social",
    icon: Share2,
    labelAr: "حساباتنا الرسمية",
    labelEn: "Official accounts",
    workspaceOnly: true,
    section: "integrations",
  },
];

export function workspaceCapabilitiesFor(role?: WorkspaceNavigationRole) {
  return workspaceNavigationFor(false, role).filter((item) => item.capability);
}

export const workspaceCapabilities = workspaceCapabilitiesFor();

export function normalizeWorkspacePins(saved: unknown[]): string[] {
  const ids = saved.filter((id): id is string => typeof id === "string");
  return [
    ...new Set(
      ids.map(
        (id) =>
          workspaceNavigation.find((item) => item.legacy?.id === id)?.id ?? id
      )
    ),
  ];
}

/** Keep saved shortcuts when a legacy navigation item is consolidated. */
export function normalizeWorkspaceNavigationIds(ids: string[]): string[] {
  return [
    ...new Set(
      ids.map((id) => (id === "integrations-hub" ? "integrations" : id))
    ),
  ];
}

/** Match legacy integration routes to the same center without changing their URLs. */
export function normalizeWorkspaceNavigationPath(pathname: string): string {
  const legacy = "/workspace/integrations";
  return pathname === legacy || pathname.startsWith(`${legacy}/`)
    ? `/settings/integrations${pathname.slice(legacy.length)}`
    : pathname;
}

export function workspaceNavigationFor(
  isPlatformAdmin: boolean,
  role?: WorkspaceNavigationRole
): NavigationItem[] {
  return workspaceNavigation.filter(
    (item) =>
      item.workspaceOnly &&
      (!item.platformAdminOnly || isPlatformAdmin) &&
      (!item.workspaceAdminOnly || role === "owner" || role === "admin")
  );
}

export function primaryNavigationCenters(
  isPlatformAdmin: boolean,
  role?: WorkspaceNavigationRole
) {
  const items = workspaceNavigationFor(isPlatformAdmin, role);

  return navigationSections.slice(0, 4).flatMap((section) => {
    const item =
      section.id === "chat"
        ? items.find((entry) => entry.id === "chat")
        : items.find((entry) => entry.section === section.id);

    return item ? [{ ...section, href: item.href }] : [];
  });
}

export function isWorkspaceNavigationPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/workspace" ||
    pathname.startsWith("/workspace/") ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/chat/") ||
    pathname === "/dashboard/studio"
  );
}

export function isStudioProviderNotReady(providers: unknown): boolean {
  return (
    Array.isArray(providers) &&
    providers.some(
      (provider) =>
        provider !== null &&
        typeof provider === "object" &&
        "provider" in provider &&
        provider.provider === "local-ffmpeg" &&
        "ready" in provider &&
        provider.ready === false
    )
  );
}
