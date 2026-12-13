/**
 * Which runtime settings this deployment has, by name only. A value is never read beyond
 * "is it set", so the result is safe to show an admin and to log at startup. Production
 * 2026-12-12: previews ran without database and search settings that production had, and nobody
 * could see that until a chat failed.
 */
export type EnvCheck = {
  name: string;
  present: boolean;
  /** required: the feature is broken without it; optional: the feature is off or degraded. */
  level: "required" | "optional";
  purposeAr: string;
  purposeEn: string;
};

const CHECKS: Omit<EnvCheck, "present">[] = [
  {
    name: "DATABASE_URL",
    level: "required",
    purposeAr: "قاعدة البيانات",
    purposeEn: "Database",
  },
  {
    name: "POSTGRES_URL",
    level: "required",
    purposeAr: "قاعدة البيانات (الاتصال المجمّع)",
    purposeEn: "Database (pooled)",
  },
  {
    name: "AUTH_SECRET",
    level: "required",
    purposeAr: "تسجيل الدخول",
    purposeEn: "Sign-in",
  },
  {
    name: "TAVILY_API_KEY",
    level: "optional",
    purposeAr: "البحث في الويب",
    purposeEn: "Web search",
  },
  {
    name: "REDIS_URL",
    level: "optional",
    purposeAr: "استكمال الرد بعد الانقطاع وحدود الطلبات",
    purposeEn: "Stream resume and rate limits",
  },
  {
    name: "COMPUTER_ENABLED",
    level: "optional",
    purposeAr: "تشغيل الكود (Vercel Sandbox، مدفوع بالاستخدام)",
    purposeEn: "Code execution (Vercel Sandbox, usage-billed)",
  },
  {
    name: "GROQ_API_KEY",
    level: "optional",
    purposeAr: "مزوّد نماذج بديل",
    purposeEn: "Backup model provider",
  },
  {
    name: "GEMINI_API_KEY",
    level: "optional",
    purposeAr: "مزوّد نماذج بديل",
    purposeEn: "Backup model provider",
  },
  {
    name: "CLOUDFLARE_ACCOUNT_ID",
    level: "optional",
    purposeAr: "توليد الصور المجاني (Cloudflare)",
    purposeEn: "Free image generation (Cloudflare)",
  },
  {
    name: "CLOUDFLARE_AI_TOKEN",
    level: "optional",
    purposeAr: "توليد الصور المجاني (Cloudflare)",
    purposeEn: "Free image generation (Cloudflare)",
  },
  {
    name: "FAL_KEY",
    level: "optional",
    purposeAr: "توليد الفيديو والصور (fal، مدفوع)",
    purposeEn: "Video and image generation (fal, paid)",
  },
  {
    name: "SENTRY_DSN",
    level: "optional",
    purposeAr: "مراقبة الأخطاء",
    purposeEn: "Error monitoring",
  },
  {
    name: "LANGSMITH_TRACING",
    level: "optional",
    purposeAr: "تتبّع النماذج",
    purposeEn: "Model tracing",
  },
  {
    name: "ALERT_WEBHOOK_URL",
    level: "optional",
    purposeAr: "تنبيهات المالك",
    purposeEn: "Owner alerts",
  },
];

/** Other names a provider may set for the same setting (Upstash on Vercel sets KV_URL). */
const ALSO_ACCEPTED: Record<string, string[]> = { REDIS_URL: ["KV_URL"] };

export function envReadiness(
  env: Record<string, string | undefined> = process.env
): EnvCheck[] {
  return CHECKS.map((check) => ({
    ...check,
    present: Boolean(env[check.name]?.trim() || ALSO_ACCEPTED[check.name]?.some((name) => env[name]?.trim())),
  }));
}

/** Names of required settings this deployment lacks. */
export function missingRequiredEnv(
  env: Record<string, string | undefined> = process.env
): string[] {
  return envReadiness(env)
    .filter((check) => check.level === "required" && !check.present)
    .map((check) => check.name);
}

/** Tables whose absence breaks a feature quietly (the request fails, the page still loads). */
export const CRITICAL_TABLES = [
  "integration_audit",
  "personal_integration_connection",
  "AgentIdentity",
  "AgentExecution",
  "Message_v2",
] as const;
