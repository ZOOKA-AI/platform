import "server-only";

import { sql } from "drizzle-orm";
import { adminDb } from "@/lib/db/queries";

/**
 * Shared request limiter for the webhook ingress.
 *
 * The previous limiter kept a `Map` per process. Serverless runs several
 * instances, so the real ceiling was `limit x instances` and a flood that
 * hopped between instances was never counted anywhere. This limiter keeps the
 * counter in Postgres, so every instance sees the same window.
 *
 * Availability rule: the database is the only shared store we have, and losing
 * it must not stop Meta's deliveries. When a counter cannot be written the
 * limiter falls back to the per-instance window and the delivery still
 * proceeds, because message-id idempotency is what actually protects the data.
 */

export type RateLimitStore = {
  /** Atomically increments the window counter and returns the new value. */
  consume: (key: string, bucket: number, expiresAt: Date) => Promise<number>;
  /** Best-effort removal of expired windows. */
  prune?: () => Promise<void>;
};

const DDL = [
  `CREATE TABLE IF NOT EXISTS "WebhookRateBucket" (
    "key" text NOT NULL,
    "bucket" bigint NOT NULL,
    "count" integer NOT NULL DEFAULT 0,
    "expiresAt" timestamp with time zone NOT NULL,
    PRIMARY KEY ("key", "bucket")
  )`,
  `CREATE INDEX IF NOT EXISTS "WebhookRateBucket_expiresAt_idx"
    ON "WebhookRateBucket" ("expiresAt")`,
  // Supabase's default privileges give anon/authenticated full rights on every new
  // public table, and its REST API serves them. The production audit (2026-11-30)
  // found this table with RLS off and DELETE/TRUNCATE granted to anon, so anyone
  // holding the project's anon key could reset webhook rate limits. The app reaches
  // it only as the owning server role, which RLS without FORCE does not restrict.
  `ALTER TABLE "WebhookRateBucket" ENABLE ROW LEVEL SECURITY`,
  `DO $$ BEGIN
    REVOKE ALL ON "WebhookRateBucket" FROM PUBLIC;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      REVOKE ALL ON "WebhookRateBucket" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      REVOKE ALL ON "WebhookRateBucket" FROM authenticated;
    END IF;
  END $$`,
];

let ensured: Promise<boolean> | null = null;

/** Uses the provisioned counter table, or creates it on legacy installs. */
function ensureTable(): Promise<boolean> {
  ensured ??= (async () => {
    try {
      const bootstrap = adminDb();
      // A provisioned service role has DML rights, not table ownership. Avoid
      // ALTER/REVOKE on that path, while preserving hardening for legacy tables.
      const rows = (await bootstrap.execute(sql`
        SELECT c.relrowsecurity
          AND NOT EXISTS (
            SELECT 1 FROM pg_roles r
            WHERE r.rolname IN ('anon', 'authenticated')
              AND has_table_privilege(r.oid, c.oid,
                'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          )
          AND NOT EXISTS (
            SELECT 1 FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
            WHERE a.grantee = 0
          ) AS ready
        FROM pg_class c
        WHERE c.oid = to_regclass('public."WebhookRateBucket"')
      `)) as unknown as { ready: boolean }[];
      if (rows[0]?.ready) {
        return true;
      }
      for (const statement of DDL) {
        await bootstrap.execute(sql.raw(statement));
      }
      return true;
    } catch {
      ensured = null;
      return false;
    }
  })();
  return ensured;
}

/** Postgres-backed store used in production. */
export function postgresRateLimitStore(): RateLimitStore {
  return {
    async consume(key, bucket, expiresAt) {
      if (!(await ensureTable())) {
        throw new Error("rate limit table unavailable");
      }
      const rows = (await adminDb().execute(sql`
        INSERT INTO "WebhookRateBucket" ("key", "bucket", "count", "expiresAt")
        VALUES (${key}, ${bucket}, 1, ${expiresAt.toISOString()})
        ON CONFLICT ("key", "bucket")
        DO UPDATE SET "count" = "WebhookRateBucket"."count" + 1
        RETURNING "count"
      `)) as unknown as { count: number }[];
      const count = Array.isArray(rows) ? rows[0]?.count : undefined;
      if (typeof count !== "number") {
        throw new Error("rate limit counter not returned");
      }
      return count;
    },
    async prune() {
      try {
        await adminDb().execute(sql`
          DELETE FROM "WebhookRateBucket" WHERE "expiresAt" < now()
        `);
      } catch {
        // Pruning is housekeeping; a failure must never affect a delivery.
      }
    },
  };
}

export type SharedRateLimiter = (clientKey: string) => Promise<boolean>;

/**
 * @param store shared counter, normally Postgres
 * @param limit requests allowed inside one window
 * @param windowSeconds window length
 * @param fallback per-instance limiter used only when the shared store fails
 */
export function createSharedRateLimiter(deps: {
  store: RateLimitStore;
  limit: number;
  windowSeconds: number;
  fallback: (clientKey: string) => boolean;
  now?: () => number;
  onSharedFailure?: (error: unknown) => void;
}): SharedRateLimiter {
  const now = deps.now ?? (() => Date.now());
  const windowMs = deps.windowSeconds * 1000;
  let lastPrune = 0;

  return async (clientKey: string) => {
    const at = now();
    const bucket = Math.floor(at / windowMs);
    const expiresAt = new Date((bucket + 1) * windowMs);
    try {
      const count = await deps.store.consume(clientKey, bucket, expiresAt);
      if (deps.store.prune && at - lastPrune > 60_000) {
        lastPrune = at;
        void deps.store.prune();
      }
      return count > deps.limit;
    } catch (error) {
      deps.onSharedFailure?.(error);
      return deps.fallback(clientKey);
    }
  };
}

/** Per-instance window, kept as the degraded path and for unit tests. */
export function createMemoryLimiter(deps: {
  limit: number;
  windowSeconds: number;
  now?: () => number;
}): (clientKey: string) => boolean {
  const now = deps.now ?? (() => Date.now());
  const windowMs = deps.windowSeconds * 1000;
  const hits = new Map<string, number[]>();
  return (clientKey: string) => {
    const at = now();
    const recent = (hits.get(clientKey) ?? []).filter(
      (seen) => at - seen < windowMs
    );
    recent.push(at);
    hits.set(clientKey, recent);
    if (hits.size > 5000) {
      for (const [key, times] of hits) {
        if (times.every((seen) => at - seen >= windowMs)) {
          hits.delete(key);
        }
      }
    }
    return recent.length > deps.limit;
  };
}
