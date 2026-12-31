import {
  bindIntegrationActor,
  inCurrentIntegrationScope,
} from "@/lib/integrations/db-phase";

/** Synthetic authenticated server context for provider tests with mocked storage. */
export function connectorActorPhase(
  organizationId: string,
  userId = "synthetic-user"
) {
  return bindIntegrationActor(
    { organizationId, userId },
    inCurrentIntegrationScope
  );
}
