import {
  reauthorizationUrl,
  safeReturnPath,
} from "@/lib/agent/connector-status";
import {
  GOOGLE_CONSENT_SCOPES,
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
} from "@/lib/integrations/google-drive/token-response";
import {
  APP_CONNECT,
  isAppConnectConfigured,
  isAppConnectProviderId,
} from "@/lib/integrations/oauth/app-connect";
import {
  isOAuthProviderId,
  OAUTH_PROVIDERS,
} from "@/lib/integrations/oauth/config";
import { isTokenProviderId } from "@/lib/integrations/token-providers";
import { connectorSettingsHref } from "@/lib/integrations/settings-link";

/**
 * Smart Connect: one Connect button per provider, the way to connect chosen from what the platform
 * already implements. Nothing here creates a new OAuth flow or widens a scope: it reads the existing
 * provider definitions and points at the existing connect routes and settings cards.
 */
export type ConnectMethod = "oauth" | "api_key" | "webhook" | "mcp";

export interface ScopeLine {
  scope: string;
  ar: string;
  en: string;
  write: boolean;
}

export interface ConnectPlan {
  providerId: string;
  method: ConnectMethod;
  /** Where the Connect button goes: the provider's own consent screen, or the settings card. */
  connectUrl: string;
  /** Same, asking only for read scopes; null when the provider has no read-only grant. */
  readOnlyConnectUrl: string | null;
  scopes: ScopeLine[];
  /** Why there is no read-only option, when there is none. */
  readOnlyNote: { ar: string; en: string } | null;
  /** The user must paste something (key, URL); false when a consent screen exists. */
  needsPastedSecret: boolean;
}

const GOOGLE_PRODUCTS = new Set(["google_drive", "gmail", "google_calendar"]);
const WEBHOOK_PROVIDERS = new Set(["n8n"]);
const MCP_PROVIDERS = new Set(["ryze"]);

const GOOGLE_SCOPE_TEXT: [
  string,
  { ar: string; en: string; write: boolean },
][] = [
  [
    GOOGLE_DRIVE_SCOPE,
    {
      ar: "قراءة ملفات Google Drive",
      en: "Read Google Drive files",
      write: false,
    },
  ],
  [
    GOOGLE_GMAIL_SCOPE,
    { ar: "قراءة رسائل Gmail", en: "Read Gmail messages", write: false },
  ],
  [
    GOOGLE_GMAIL_SEND_SCOPE,
    { ar: "إرسال رسائل من Gmail", en: "Send Gmail messages", write: true },
  ],
  [
    GOOGLE_CALENDAR_SCOPE,
    {
      ar: "قراءة أحداث التقويم وإنشاؤها",
      en: "Read and create calendar events",
      write: true,
    },
  ],
];

const SCOPE_TEXT: Record<string, { ar: string; en: string; write: boolean }> = {
  ...Object.fromEntries(GOOGLE_SCOPE_TEXT),
  repo: {
    ar: "الوصول إلى المستودعات، ومنها الخاصة",
    en: "Repository access, including private",
    write: true,
  },
  "read:user": {
    ar: "قراءة ملفك الشخصي",
    en: "Read your profile",
    write: false,
  },
  openid: { ar: "تسجيل الهوية", en: "Sign-in identity", write: false },
  profile: { ar: "الاسم والصورة", en: "Name and picture", write: false },
  email: { ar: "البريد الإلكتروني", en: "Email address", write: false },
  w_member_social: {
    ar: "النشر باسمك (بموافقتك)",
    en: "Post as you (you approve each)",
    write: true,
  },
  "tweet.read": { ar: "قراءة التغريدات", en: "Read posts", write: false },
  "tweet.write": {
    ar: "النشر (بموافقتك)",
    en: "Post (you approve each)",
    write: true,
  },
  "users.read": { ar: "قراءة الحساب", en: "Read the account", write: false },
  "offline.access": {
    ar: "البقاء متصلاً دون إعادة الدخول",
    en: "Stay connected without signing in again",
    write: false,
  },
  pages_show_list: { ar: "عرض صفحاتك", en: "List your pages", write: false },
  pages_read_engagement: {
    ar: "قراءة تفاعل الصفحات",
    en: "Read page engagement",
    write: false,
  },
  pages_manage_posts: {
    ar: "نشر منشورات الصفحات (بموافقتك)",
    en: "Publish page posts (you approve each)",
    write: true,
  },
  instagram_basic: {
    ar: "قراءة حساب Instagram",
    en: "Read the Instagram account",
    write: false,
  },
  instagram_content_publish: {
    ar: "النشر على Instagram (بموافقتك)",
    en: "Publish to Instagram (you approve each)",
    write: true,
  },
  read_products: {
    ar: "قراءة منتجات المتجر",
    en: "Read store products",
    write: false,
  },
  read_orders: {
    ar: "قراءة طلبات المتجر",
    en: "Read store orders",
    write: false,
  },
  "channels:read": { ar: "عرض القنوات", en: "List channels", write: false },
  "team:read": {
    ar: "قراءة بيانات مساحة العمل",
    en: "Read workspace info",
    write: false,
  },
  "chat:write": {
    ar: "إرسال رسائل (بموافقتك)",
    en: "Send messages (you approve each)",
    write: true,
  },
  read_content: {
    ar: "قراءة الصفحات التي تختارها",
    en: "Read the pages you choose",
    write: false,
  },
  offline: {
    ar: "البقاء متصلاً دون إعادة الدخول",
    en: "Stay connected without signing in again",
    write: false,
  },
  "workspaces:read": {
    ar: "قراءة مساحات العمل",
    en: "Read workspaces",
    write: false,
  },
  "projects:read": { ar: "قراءة المشاريع", en: "Read projects", write: false },
  oauth: {
    ar: "ربط الحساب بزوكا",
    en: "Link the account to ZOOKA",
    write: false,
  },
  "crm.objects.contacts.read": {
    ar: "قراءة جهات الاتصال",
    en: "Read contacts",
    write: false,
  },
  "crm.objects.deals.read": {
    ar: "قراءة الصفقات",
    en: "Read deals",
    write: false,
  },
  "data.records:read": {
    ar: "قراءة سجلات الجداول التي تختارها",
    en: "Read records in the bases you choose",
    write: false,
  },
  "schema.bases:read": {
    ar: "قراءة أسماء القواعد والجداول",
    en: "Read base and table names",
    write: false,
  },
};

function lines(scopes: string[]): ScopeLine[] {
  return scopes.map((scope) => ({
    scope,
    ...(SCOPE_TEXT[scope] ?? {
      ar: scope,
      en: scope,
      write: /write|manage|publish|send|events/i.test(scope),
    }),
  }));
}

function withQuery(url: string, extra: Record<string, string>): string {
  const [path, query = ""] = url.split("?");
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(extra)) {
    params.set(key, value);
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

/** How this provider connects, what it asks for, and where the button goes. */
export function connectPlanFor(
  providerId: string,
  returnTo?: string | null
): ConnectPlan {
  const settings = connectorSettingsHref(providerId, returnTo);

  if (GOOGLE_PRODUCTS.has(providerId)) {
    const connectUrl = reauthorizationUrl(providerId, returnTo);
    const calendar = providerId === "google_calendar";
    return {
      providerId,
      method: "oauth",
      connectUrl,
      readOnlyConnectUrl: calendar
        ? null
        : withQuery(connectUrl, { access: "read" }),
      scopes: lines([
        GOOGLE_DRIVE_SCOPE,
        GOOGLE_GMAIL_SCOPE,
        GOOGLE_GMAIL_SEND_SCOPE,
        GOOGLE_CALENDAR_SCOPE,
      ]),
      readOnlyNote: calendar
        ? {
            ar: "ربط التقويم يتطلب الموافقة على صلاحية التقويم. خيار القراءة لـ Drive وGmail لا يربط التقويم.",
            en: "Connecting Calendar requires permission for calendar events. The Drive and Gmail read-only option does not connect Calendar.",
          }
        : null,
      needsPastedSecret: false,
    };
  }

  if (isOAuthProviderId(providerId)) {
    const definition = OAUTH_PROVIDERS[providerId];
    return {
      providerId,
      method: "oauth",
      connectUrl: reauthorizationUrl(providerId, returnTo),
      readOnlyConnectUrl: null,
      scopes: lines(definition?.scopes ?? []),
      readOnlyNote:
        providerId === "github"
          ? {
              ar: "GitHub لا يوفر صلاحية قراءة فقط للمستودعات الخاصة؛ كل كتابة تنتظر موافقتك في المحادثة.",
              en: "GitHub has no read-only grant for private repositories; every write waits for your approval in the chat.",
            }
          : providerId === "vercel"
            ? {
                ar: "صلاحيات Vercel تُحدَّد على التكامل نفسه عند الموافقة.",
                en: "Vercel permissions are set on the integration itself at approval.",
              }
            : {
                ar: "هذا المزود لا يوفر تفويضاً للقراءة فقط هنا؛ كل نشر ينتظر موافقتك.",
                en: "This provider offers no read-only grant here; every post waits for your approval.",
              },
      needsPastedSecret: false,
    };
  }

  // One-click consent for apps that used to need a pasted token, once ZOOKA's app is registered.
  if (
    isAppConnectProviderId(providerId) &&
    isAppConnectConfigured(providerId)
  ) {
    const safe = safeReturnPath(returnTo ?? null);
    const back = safe ? `?returnTo=${encodeURIComponent(safe)}` : "";
    return {
      providerId,
      method: "oauth",
      // Shopify first asks which store, on the settings card; the others go straight to consent.
      connectUrl: APP_CONNECT[providerId].needsShop
        ? settings
        : `/api/integrations/${providerId}/connect${back}`,
      readOnlyConnectUrl: null,
      scopes: lines(APP_CONNECT[providerId].scopes),
      readOnlyNote: null,
      needsPastedSecret: false,
    };
  }

  if (WEBHOOK_PROVIDERS.has(providerId)) {
    return {
      providerId,
      method: "webhook",
      connectUrl: settings,
      readOnlyConnectUrl: null,
      scopes: [],
      readOnlyNote: {
        ar: "n8n يعطي مفتاح API واحداً بصلاحيات كاملة؛ ZOOKA يقرأ فقط ويطلب موافقتك قبل تشغيل أي workflow.",
        en: "n8n issues one full-access API key; ZOOKA only reads and asks before running any workflow.",
      },
      needsPastedSecret: true,
    };
  }

  if (MCP_PROVIDERS.has(providerId)) {
    return {
      providerId,
      method: "mcp",
      connectUrl: settings,
      readOnlyConnectUrl: null,
      scopes: [],
      readOnlyNote: null,
      needsPastedSecret: true,
    };
  }

  return {
    providerId,
    method: "api_key",
    connectUrl: settings,
    readOnlyConnectUrl: null,
    scopes: [],
    readOnlyNote: isTokenProviderId(providerId)
      ? {
          ar: "إن كان المزود يسمح بمفتاح للقراءة فقط، أنشئ مفتاحاً بهذه الصلاحية والصقه هنا.",
          en: "If the provider allows a read-only key, create one with that permission and paste it here.",
        }
      : null,
    needsPastedSecret: true,
  };
}

/**
 * Ready-made templates. They name placeholders, never a real secret: the user's n8n API key and
 * ZOOKA MCP key are created in their own consoles and are never printed here.
 */
export const N8N_WEBHOOK_TEMPLATE = {
  name: "ZOOKA-AI → n8n (webhook, header auth)",
  nodes: [
    {
      parameters: {
        httpMethod: "POST",
        path: "zooka-task",
        authentication: "headerAuth",
        responseMode: "lastNode",
      },
      name: "ZOOKA webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
    },
    {
      parameters: {
        values: { string: [{ name: "status", value: "received" }] },
      },
      name: "Reply",
      type: "n8n-nodes-base.set",
      typeVersion: 3,
      position: [260, 0],
    },
  ],
  connections: {
    "ZOOKA webhook": { main: [[{ node: "Reply", type: "main", index: 0 }]] },
  },
} as const;

export function mcpClientTemplate(origin: string) {
  return {
    mcpServers: {
      "zooka-ai": {
        url: `${origin}/api/mcp`,
        headers: { Authorization: "Bearer <ZOOKA MCP key from /settings/mcp>" },
      },
    },
  };
}
