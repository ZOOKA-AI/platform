import "server-only";

import postgres from "postgres";
import {
  assertDatabaseBinding,
  hasDatabaseTimeoutOptions,
  sameDatabaseTarget,
} from "@/lib/db/connection-policy";
import { platformDatabaseUrl } from "@/lib/db/platform-client";
import { postgresTlsOptions } from "@/lib/db/tls-options.mjs";

export async function withApprovalReporterClient(
  read: (tx: postgres.TransactionSql) => Promise<number | null>
): Promise<number | null> {
  const configured = process.env.DATABASE_URL_APPROVAL_REPORTER;
  if (!configured) {
    return null;
  }
  const url = assertDatabaseBinding(configured, "approval_reporter");
  const scheduler = platformDatabaseUrl();
  if (
    !scheduler ||
    !sameDatabaseTarget(url, scheduler) ||
    hasDatabaseTimeoutOptions(url)
  ) {
    return null;
  }
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    connect_timeout: 5,
    connection: { statement_timeout: 5000 },
    ...postgresTlsOptions(url),
  });
  try {
    return await sql.begin("read only", (tx) => read(tx));
  } finally {
    await sql.end({ timeout: 5 }).catch(() => undefined);
  }
}
