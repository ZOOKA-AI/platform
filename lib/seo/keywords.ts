/**
 * Search keyword sets for the public surfaces that describe ZOOKA-AI features.
 *
 * Rules for adding a keyword:
 * - it must be something a person actually types into Google or an in-app search;
 * - it must describe something the product really does today (no invented capability);
 * - Arabic first, then the English form a searcher would use.
 *
 * These sets are metadata only: they never render as visible copy.
 */

/** Explore: projects, templates, code and tasks in one space. */
export const exploreKeywords: string[] = [
  // Arabic intent
  "استكشاف ZOOKA",
  "قوالب ذكاء اصطناعي جاهزة",
  "مشاريع ذكاء اصطناعي",
  "قوالب مشاريع عربية",
  "منصة وكلاء ذكاء اصطناعي",
  "مساحة عمل ذكية",
  "استكشاف المشاريع والقوالب",
  // English intent
  "ZOOKA explore",
  "AI project templates",
  "AI workspace explore",
  "AI agent platform",
  "browse AI templates",
];

/** الموجز — the brief field that turns written sentences into a structured document. */
export const briefKeywords: string[] = [
  // Arabic intent
  "الموجز",
  "موجز المشروع",
  "كتابة موجز مشروع",
  "الموجز التنفيذي",
  "تحويل الموجز إلى مستند",
  "مستند مشروع من الموجز",
  "موجز بالعربي للذكاء الاصطناعي",
  // English intent
  "AI project brief",
  "brief to document",
  "project brief generator",
  "write a project brief",
  "structured brief AI",
];

/** المتصفح — the live browser session the agent drives inside the workspace. */
export const browserKeywords: string[] = [
  // Arabic intent
  "المتصفح المباشر",
  "متصفح الوكيل",
  "تصفح آلي للمواقع",
  "أتمتة المتصفح",
  "وكيل يتصفح الإنترنت",
  "جلسة متصفح حقيقية",
  "تصفح مواقع من مساحة العمل",
  // English intent
  "live browser agent",
  "AI browser automation",
  "agent live browser session",
  "browser control AI",
  "real browser session",
];

/**
 * Every keyword the public explore surface should be findable by.
 * Deduplicated so the metadata tag stays clean.
 */
export const explorePageKeywords: string[] = Array.from(
  new Set([...exploreKeywords, ...briefKeywords, ...browserKeywords]),
);
