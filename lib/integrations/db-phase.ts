import "server-only";

import type { TenantContext } from "@/lib/db/tenant";
import { runInTenantPhase } from "@/lib/db/tenant-client";

/** Internal DB-only boundary; provider requests must run outside this callback. */
export type IntegrationDbPhase = <T>(work: () => Promise<T>) => Promise<T>;

/** Legacy request-owned callers already establish their own database scope. */
export const inCurrentIntegrationScope: IntegrationDbPhase = (work) => work();

/** The identity comes from the authenticated tool factory, never tool input. */
export function integrationDbPhases(
  context: TenantContext
): IntegrationDbPhase {
  return (work) => runInTenantPhase(context, work);
}
