import "server-only";

import type { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { drizzleDateSafe } from "@/lib/db/date-params";
import {
  attachPostgresPool,
  poolLifecycleOptions,
} from "@/lib/db/pool-lifecycle";
import { assertDatabaseBinding } from "./connection-policy";
import { tenantScopeEnabled } from "./tenant";
import { postgresTlsOptions } from "./tls-options.mjs";

/**
 * The bootstrap connection.
 *
 * Row level security is enforced per tenant, which means a tenant transaction can
 * only write rows for a tenant the caller already belongs to. Some operations
 * genuinely happen before that is true:
 *
 * onboarding: the first organisation and its first membership
 * membership changes performed by an administrator of that organisation
 * subscription lifecycle driven by a signature-verified Stripe webhook
 *
 * Those cannot be expressed as a tenant policy without letting any user add
 * themselves to any organisation, which is the escalation the WITH CHECK clause
 * exists to prevent. They therefore use a separate, explicitly scoped connection
 * instead of weakening the policy.
 *
 * This is not the ordinary request path. Ordinary application requests run on the
 * runtime role. If this URL is absent, callers fall back to the shared connection,
 * which is the current behaviour while enforcement is off.
 */

let cached: ReturnType<typeof postgres> | null = null;
let cachedDb: ReturnType<typeof drizzle> | null = null;

/** True when a bootstrap connection is configured and enforcement is on. */
export function serviceConnectionAvailable(): boolean {
  return tenantScopeEnabled() && Boolean(process.env.DATABASE_URL_SERVICE);
}

export function serviceDb(): ReturnType<typeof drizzle> {
  const url = process.env.DATABASE_URL_SERVICE;
  if (!url) {
    throw new Error("DATABASE_URL_SERVICE is not configured");
  }

  assertDatabaseBinding(url, "service");

  if (!cached) {
    cached = attachPostgresPool(
      () =>
        postgres(url, {
          prepare: false,
          max: 2,
          connect_timeout: 10,
          ...poolLifecycleOptions(),
          ...postgresTlsOptions(url),
        }),
      "service"
    );
  }
  if (!cachedDb) {
    cachedDb = drizzleDateSafe(cached);
  }
  return cachedDb;
}
