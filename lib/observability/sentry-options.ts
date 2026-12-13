/**
 * One Sentry setup for the server, the edge and the browser, sized for the free plan.
 *
 * Nothing is sent until a DSN exists: installing Sentry from the Vercel Marketplace adds
 * `NEXT_PUBLIC_SENTRY_DSN` (and the build-time `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`),
 * and a redeploy switches error reports on with no code change. `SENTRY_DSN` is also accepted.
 *
 * The free plan counts errors per month, so this sends errors only (no performance traces, no
 * replays), caps each process at a small number of events a minute, and strips anything that could
 * carry a user's data: request, user, breadcrumbs, extra context and the exception text.
 */

type SentryEvent = {
  request?: unknown;
  user?: unknown;
  breadcrumbs?: unknown;
  extra?: unknown;
  exception?: { values?: { value?: string }[] };
};

type Env = Record<string, string | undefined>;

function bounded(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const n = Number(value);
  return Number.isFinite(n) && value !== undefined && value !== ""
    ? Math.min(max, Math.max(min, n))
    : fallback;
}

/** Strips an event of everything that could carry a user's data. */
export function sanitizeEvent<E extends SentryEvent>(event: E): E {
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
}

/** At most `limit` events per minute from this process; the rest are dropped, not queued. */
export function minuteBudget(limit: number, now: () => number = Date.now) {
  let windowStart = 0;
  let used = 0;
  return () => {
    const t = now();
    if (t - windowStart >= 60_000) {
      windowStart = t;
      used = 0;
    }
    if (used >= limit) {
      return false;
    }
    used += 1;
    return true;
  };
}

export function sentryOptions(
  side: "server" | "client",
  env: Env = process.env
) {
  const dsn =
    side === "server"
      ? env.SENTRY_DSN || env.NEXT_PUBLIC_SENTRY_DSN
      : env.NEXT_PUBLIC_SENTRY_DSN;
  const allow = minuteBudget(
    bounded(env.SENTRY_MAX_EVENTS_PER_MINUTE, 10, 0, 100)
  );
  return {
    dsn: dsn || undefined,
    enabled: Boolean(dsn),
    environment: env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV ?? "development",
    release: env.VERCEL_GIT_COMMIT_SHA ?? env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
    sampleRate: bounded(env.SENTRY_SAMPLE_RATE, 1, 0, 1),
    sendDefaultPii: false,
    maxBreadcrumbs: 0,
    beforeSend<E extends SentryEvent>(event: E): E | null {
      return allow() ? sanitizeEvent(event) : null;
    },
  };
}
