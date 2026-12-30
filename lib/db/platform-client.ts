import postgres from "postgres";
import {
  assertDatabaseBinding,
  DatabaseBindingError,
  hasDatabaseTimeoutOptions,
  primaryDatabaseUrl,
} from "./connection-policy";
import { postgresTlsOptions } from "./tls-options.mjs";

/**
 * A cross-tenant connection, for the one job that genuinely has no tenant: the
 * scheduler, which must choose work across workspaces before it can hand each
 * task to that workspace's own transaction.
 *
 * This is a deliberately separate credential from the runtime and tenant ones. It
 * is never used to read or write anybody's data beyond the queue selection, and
 * it uses the same explicit environment binding as the other database channels,
 * so a preview cannot select work from the production database.
 */

export class PlatformUnavailable extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "PlatformUnavailable";
  }
}

export function platformDatabaseUrl(): string | null {
  try {
    const url = process.env.DATABASE_URL_PLATFORM;
    if (url && url.trim()) {
      return assertDatabaseBinding(url, "platform");
    }
    // A deployment without tenant enforcement may reuse its validated primary
    // credential. With RLS on, a platform credential is required: no fallback.
    if (process.env.TENANT_RLS_ENABLED !== "on") {
      let primary = primaryDatabaseUrl();
      if (!primary) {
        return null;
      }

      const parsed = new URL(primary);
      const deployed =
        process.env.VERCEL_ENV === "production" ||
        process.env.VERCEL_ENV === "preview";
      const sharedPooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(
        parsed.hostname.toLowerCase().replace(/\.$/, "")
      );
      if (deployed && sharedPooler && parsed.port === "6543") {
        // primaryDatabaseUrl validated both raw aliases before this conversion.
        // Supabase's shared pooler uses 5432 for session locks. Change only the
        // authority port; preserve the credential, host, path and query verbatim.
        const authorityEnd = primary.indexOf("/", primary.indexOf("://") + 3);
        const portStart = primary.lastIndexOf(":", authorityEnd);
        primary = `${primary.slice(0, portStart)}:5432${primary.slice(authorityEnd)}`;
      }
      return assertDatabaseBinding(primary, "platform");
    }
    return null;
  } catch (error) {
    if (error instanceof DatabaseBindingError) {
      throw new PlatformUnavailable(error.message);
    }
    throw error;
  }
}

/**
 * Runs `fn` on a single-connection client and closes it afterwards. One
 * connection matters: the scheduler's overlap lock is session-scoped, so it must
 * be taken and released on the same socket.
 */
export async function withPlatformClient<T>(
  fn: (sql: ReturnType<typeof postgres>) => Promise<T>,
  timeouts?: { connectSeconds: number; statementMs: number; lockMs: number }
): Promise<T> {
  const url = platformDatabaseUrl();
  if (!url) {
    throw new PlatformUnavailable("platform_connection_required");
  }
  if (timeouts && hasDatabaseTimeoutOptions(url)) {
    throw new PlatformUnavailable("platform_timeout_options_not_allowed");
  }
  const client = postgres(url, {
    max: 1,
    // A worker can run for minutes without issuing SQL on the lock session.
    // The finally block below closes this dedicated client after the pass.
    idle_timeout: 0,
    max_lifetime: 0,
    ...(timeouts && {
      connect_timeout: timeouts.connectSeconds,
      connection: {
        statement_timeout: timeouts.statementMs,
        lock_timeout: timeouts.lockMs,
      },
    }),
    ...postgresTlsOptions(url),
  });
  try {
    return await fn(client);
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}
