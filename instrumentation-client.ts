import { init } from "@sentry/nextjs";
import { initBotId } from "botid/client/core";
import { sentryOptions } from "./lib/observability/sentry-options";

// Only literal NEXT_PUBLIC_ reads are inlined into the browser bundle, so each is named here.
const options = sentryOptions("client", {
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
  NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA:
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
});
if (options.enabled) {
  init(options);
}

initBotId({
  protect: [
    {
      path: "/api/chat",
      method: "POST",
    },
  ],
});
