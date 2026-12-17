import "server-only";

import postgres from "postgres";
import {
  attachPostgresPool,
  poolLifecycleOptions,
} from "@/lib/db/pool-lifecycle";

let pool: ReturnType<typeof postgres> | undefined;

/** Global internal budget only. Never fall back to a tenant or owner connection. */
export async function internalBudgetConnection() {
  const url = process.env.DATABASE_URL_INTERNAL_BUDGET;
  if (!url) {
    throw new Error("DATABASE_URL_INTERNAL_BUDGET is not configured.");
  }

  pool ??= attachPostgresPool(
    () => postgres(url, { max: 2, prepare: false, ...poolLifecycleOptions() }),
    "internal-budget"
  );
  const [role] = await pool`
    SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
  `;
  if (role?.rolname !== "zooka_finance" || role.rolsuper || role.rolbypassrls) {
    throw new Error(
      "Internal budget requires the dedicated zooka_finance role."
    );
  }
  return pool;
}
