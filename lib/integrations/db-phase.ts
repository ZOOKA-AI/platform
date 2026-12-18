import "server-only";

import type { TenantContext } from "@/lib/db/tenant";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { type ConnectorActor, connectorActor } from "@/lib/integrations/actor";

/** Internal DB-only boundary; provider requests must run outside this callback. */
export interface IntegrationDbPhase {
  <T>(work: () => Promise<T>): Promise<T>;
  readonly actor?: ConnectorActor;
}

/** Legacy request-owned callers already establish their own database scope. */
export const inCurrentIntegrationScope: IntegrationDbPhase = (work) => work();

/** Bind only server-resolved identity; a model/tool input is never an actor. */
export function bindIntegrationActor(
  actor: ConnectorActor,
  runDb: IntegrationDbPhase
): IntegrationDbPhase {
  const phase: IntegrationDbPhase = (work) => runDb(work);
  Object.defineProperty(phase, "actor", {
    value: Object.freeze({
      organizationId: actor.organizationId,
      userId: actor.userId,
    }),
  });
  return phase;
}

export function integrationActor(
  runDb: IntegrationDbPhase,
  organizationId: string
): ConnectorActor | null {
  const actor = runDb.actor;
  return actor?.organizationId === organizationId
    ? connectorActor(organizationId, actor.userId)
    : null;
}

/** The identity comes from the authenticated tool factory, never tool input. */
export function integrationDbPhases(
  context: TenantContext
): IntegrationDbPhase {
  const boundContext = Object.freeze({
    organizationId: context.organizationId,
    userId: context.userId,
  });
  const phase: IntegrationDbPhase = (work) =>
    runInTenantPhase(boundContext, work);
  const actor = connectorActor(
    boundContext.organizationId,
    boundContext.userId
  );
  return actor ? bindIntegrationActor(actor, phase) : phase;
}
