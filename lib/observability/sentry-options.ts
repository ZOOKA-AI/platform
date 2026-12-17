import type {
  EventHint,
  ErrorEvent as SentryError,
  Event as SentryEvent,
} from "@sentry/nextjs";

type Env = Record<string, string | undefined>;
type Envelope = [unknown, [unknown, unknown][]];
interface EnvelopeClient {
  on: (hook: "beforeEnvelope", filter: (envelope: Envelope) => void) => void;
}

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
  const approved = new WeakMap<object, SentryError>();
  return {
    dsn: dsn || undefined,
    enabled: Boolean(dsn),
    environment,
    release,
    sampleRate: bounded(env.SENTRY_SAMPLE_RATE, 1, 0, 1),
    sendDefaultPii: false,
    sendClientReports: false,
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
        setup(client: EnvelopeClient) {
          // In Sentry 11 internal errors skip processors and beforeSend, and
          // attachments are appended later. Only forward a snapshot we approved.
          // The SDK skips sending envelopes with no items.
          client.on("beforeEnvelope", (envelope) => {
            const items = envelope[1];
            const payload = items.length === 1 ? items[0][1] : undefined;
            envelope[0] = {};
            items.length = 0;
            if (!payload || typeof payload !== "object") {
              return;
            }
            const safe = approved.get(payload);
            if (safe) {
              approved.delete(payload);
              envelope[0] = {
                event_id: safe.event_id,
                sent_at: new Date().toISOString(),
              };
              items.push([{ type: "event" }, safe]);
            }
          });
        },
      },
    ],
    beforeSend(event: SentryEvent, hint?: EventHint): SentryError | null {
      if (
        !dsn ||
        event.type !== undefined ||
        hint?.attachments?.length ||
        !allow()
      ) {
        return null;
      }
      const safe = sanitizeEvent(event);
      // Only build metadata is trusted for grouping. A caller can set any
      // event field, including its original ID, fingerprint and release.
      safe.event_id = globalThis.crypto?.randomUUID?.().replaceAll("-", "");
      safe.environment = environment;
      safe.release = release;
      safe.fingerprint = [side, safe.exception?.values?.[0]?.type ?? "Error"];
      approved.set(safe, structuredClone(safe));
      return safe;
    },
  };
}
