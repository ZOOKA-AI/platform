import type {
  EventHint,
  ErrorEvent as SentryError,
  Event as SentryEvent,
} from "@sentry/nextjs";

type Env = Record<string, string | undefined>;

const errorTypes = new Set([
  "AbortError",
  "AggregateError",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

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

// Build a fresh event. Even the Next.js context contains the actual request
// path, and a single stack frame may contain source, local variables and URLs.
export function sanitizeEvent(event: SentryEvent): SentryError {
  const name = event.exception?.values?.[0]?.type;
  const type = name && errorTypes.has(name) ? name : "Error";
  return {
    type: undefined,
    level: "error",
    exception: {
      values: [{ type, value: "Sanitized application error" }],
    },
  };
}

function blocked(event: SentryEvent, hint?: EventHint) {
  // The SDK appends attachments to the envelope after beforeSend. Internal
  // SDK exceptions bypass beforeSend entirely, so filter them earlier too.
  return (
    event.type !== undefined ||
    Boolean(hint?.attachments?.length) ||
    hint?.data?.__sentry__ === true
  );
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
    (side === "server" && env.SENTRY_DSN?.trim()) ||
    env.NEXT_PUBLIC_SENTRY_DSN?.trim();
  const deployment = env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV;
  const environment =
    deployment === "production" || deployment === "preview"
      ? deployment
      : "development";
  const sha =
    env.VERCEL_GIT_COMMIT_SHA ?? env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA;
  const release = sha && /^[a-f0-9]{40}$/i.test(sha) ? sha : undefined;
  const allow = minuteBudget(
    bounded(env.SENTRY_MAX_EVENTS_PER_MINUTE, 10, 0, 100)
  );
  return {
    dsn: dsn || undefined,
    enabled: Boolean(dsn),
    environment,
    release,
    sampleRate: bounded(env.SENTRY_SAMPLE_RATE, 1, 0, 1),
    sendDefaultPii: false,
    maxBreadcrumbs: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    integrations: [
      {
        name: "ErrorEventsOnly",
        processEvent(event: SentryEvent, hint: EventHint) {
          return blocked(event, hint) ? null : event;
        },
      },
    ],
    beforeSend(event: SentryEvent, hint?: EventHint): SentryError | null {
      if (!dsn || blocked(event, hint) || !allow()) {
        return null;
      }
      const safe = sanitizeEvent(event);
      // Only build metadata is trusted for grouping. A caller can set any
      // event field, including its original ID, fingerprint and release.
      safe.event_id = globalThis.crypto?.randomUUID?.().replaceAll("-", "");
      safe.environment = environment;
      safe.release = release;
      safe.fingerprint = [side, safe.exception?.values?.[0]?.type ?? "Error"];
      return safe;
    },
  };
}
