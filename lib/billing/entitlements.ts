import { GUEST_FREE_MESSAGES } from "@/lib/copy";
import { workspacePlans } from "@/lib/saas/plans";

/**
 * One plan contract for the whole site.
 *
 * Marketing copy, the pricing cards, the demo widget and the post-sign-up
 * notice all read from here. Numbers come from `workspacePlans` (the values
 * Stripe and the API enforce), so the page can never promise a limit the
 * server does not honour.
 */
export const PLANS = {
  guest: {
    dailyMessages: GUEST_FREE_MESSAGES,
    gmail: false,
    drive: false,
    agentMode: false,
  },
  free: {
    monthlyMessages: workspacePlans.free.monthlyMessages,
    models: "basic" as const,
    gmail: true,
    drive: true,
    agentMode: false,
    integrations: "catalog" as const,
  },
  pro: {
    priceUsd: workspacePlans.pro.price,
    monthlyMessages: workspacePlans.pro.monthlyMessages,
    agentRuns: workspacePlans.pro.monthlyAgentRuns,
    webSearch: workspacePlans.pro.monthlyWebSearches,
    models: "advanced" as const,
    gmail: true,
    drive: true,
    agentMode: true,
    integrations: "catalog" as const,
  },
  business: {
    priceUsd: workspacePlans.business.price,
    monthlyMessages: workspacePlans.business.monthlyMessages,
    agentRuns: workspacePlans.business.monthlyAgentRuns,
    webSearch: workspacePlans.business.monthlyWebSearches,
    models: "advanced" as const,
    gmail: true,
    drive: true,
    agentMode: true,
    integrations: "catalog" as const,
  },
} as const;

export type PlanKey = keyof typeof PLANS;

const numberFormat = (value: number, lang: "ar" | "en") =>
  value.toLocaleString(lang === "ar" ? "ar-EG" : "en-US");

/**
 * Connection and read access are available on Free. Actions on connected
 * services require a paid Agent plan and remain subject to permissions and limits.
 */
export function planFeatures(lang: "ar" | "en") {
  const ar = lang === "ar";
  return {
    free: [
      ar
        ? `${numberFormat(PLANS.free.monthlyMessages, lang)} رسالة شهريًا`
        : `${numberFormat(PLANS.free.monthlyMessages, lang)} messages / month`,
      ar ? "النماذج الأساسية" : "Basic models",
      ar ? "مساحة عمل واحدة" : "One workspace",
      ar
        ? "ربط حساباتك في الخدمات المتاحة وقراءة بياناتها في المحادثة"
        : "Connect your own accounts in available services and read their data in Chat",
      ar
        ? "المحادثة للقراءة فقط؛ التنفيذ بوضع الوكيل المدفوع"
        : "Chat is read-only; actions need paid Agent mode",
    ],
    pro: [
      ar
        ? `${numberFormat(PLANS.pro.monthlyMessages, lang)} رسالة شهريًا`
        : `${numberFormat(PLANS.pro.monthlyMessages, lang)} messages / month`,
      ar
        ? `${numberFormat(PLANS.pro.agentRuns, lang)} تشغيل وكيل`
        : `${numberFormat(PLANS.pro.agentRuns, lang)} agent runs`,
      ar
        ? "تنفيذ الإجراءات المتاحة على الموصلات بوضع الوكيل"
        : "Agent actions on supported connectors",
    ],
    business: [
      ar
        ? `${numberFormat(PLANS.business.monthlyMessages, lang)} رسالة شهريًا`
        : `${numberFormat(PLANS.business.monthlyMessages, lang)} messages / month`,
      ar
        ? `${numberFormat(PLANS.business.agentRuns, lang)} تشغيل وكيل`
        : `${numberFormat(PLANS.business.agentRuns, lang)} agent runs`,
      ar
        ? "تنفيذ الإجراءات المتاحة على الموصلات بوضع الوكيل"
        : "Agent actions on supported connectors",
    ],
  };
}

/** Keep the free connection/read benefit separate from paid Agent execution. */
export function freeUpsell(lang: "ar" | "en") {
  const ar = lang === "ar";
  return ar
    ? `حسابك المجاني يحفظ المحادثة: ${numberFormat(PLANS.free.monthlyMessages, lang)} رسالة شهريًا بنماذج أساسية، مع ربط حساباتك في الخدمات المتاحة وقراءة بياناتها في المحادثة. المحادثة للقراءة فقط في كل الخطط؛ تنفيذ الإجراءات يحتاج وضع الوكيل بخطة مدفوعة.`
    : `A free account saves this chat: ${numberFormat(PLANS.free.monthlyMessages, lang)} messages a month on basic models, with connections to your own accounts in available services and data reading in Chat. Chat stays read-only on every plan; actions require Agent mode on a paid plan.`;
}
