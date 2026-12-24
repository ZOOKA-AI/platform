import { captureRequestError, init } from "@sentry/nextjs";
import { registerOTel } from "@vercel/otel";
import { sentryOptions } from "./lib/observability/sentry-options";
import { missingRequiredEnv } from "./lib/ops/env-readiness";

export function register() {
  registerOTel({ serviceName: "chatbot" });
  // Names only: a deployment missing a required setting says so once at startup, in the logs.
  const missing = missingRequiredEnv();
  if (missing.length > 0 && process.env.NODE_ENV === "production") {
    console.error("startup_env_missing", {
      missing,
      environment: process.env.VERCEL_ENV ?? "unknown",
    });
  }
  const options = sentryOptions("server");
  if (options.enabled) {
    init(options);
  }
}

// Errors thrown while rendering or in route handlers reach Sentry too (no-op without a DSN).
export const onRequestError = captureRequestError;
