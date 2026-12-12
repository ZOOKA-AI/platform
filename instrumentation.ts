import { init } from "@sentry/nextjs";
import { registerOTel } from "@vercel/otel";
import { missingRequiredEnv } from "./lib/ops/env-readiness";

export function register() {
  registerOTel({ serviceName: "chatbot" });
  // Names only: a deployment missing a required setting says so once at startup, in the logs.
  const missing = missingRequiredEnv();
  if (missing.length > 0 && process.env.NODE_ENV === "production") {
    console.error("startup_env_missing", { missing, environment: process.env.VERCEL_ENV ?? "unknown" });
  }
  init({
    dsn: process.env.SENTRY_DSN,
    beforeSend(event) {
      event.request = undefined;
      event.user = undefined;
      event.breadcrumbs = undefined;
      event.extra = undefined;
      if (event.exception?.values) {
        for (const exception of event.exception.values) {
          exception.value = "Sanitized application error";
        }
      }
      return event;
    },
  });
}
