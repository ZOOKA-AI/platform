import {
  DatabaseBindingError,
  primaryDatabaseUrl,
} from "../../lib/db/connection-policy";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";

/** Shared by the worker and its health probe so both verify the same database. */
export function selfhostDatabaseConnection(
  env: Readonly<Record<string, string | undefined>> = process.env
) {
  const url = primaryDatabaseUrl({
    ...env,
    DATABASE_URL: env.DATABASE_URL || undefined,
    POSTGRES_URL: env.POSTGRES_URL || undefined,
  });
  if (!url) {
    throw new DatabaseBindingError("main", "connection_required");
  }

  const tls = postgresTlsOptions(url);
  if (
    (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "production") &&
    !tls.ssl
  ) {
    throw new DatabaseBindingError("main", "verify_full_required");
  }
  return { url, tls };
}
