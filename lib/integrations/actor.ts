import "server-only";

/** The person who authorized an account, resolved by a server-side caller. */
export interface ConnectorActor {
  readonly organizationId: string;
  readonly userId: string;
}

export function connectorActor(
  organizationId: string,
  userId: string | null | undefined
): ConnectorActor | null {
  if (
    typeof organizationId !== "string" ||
    !organizationId ||
    typeof userId !== "string" ||
    !userId
  ) {
    return null;
  }
  return Object.freeze({ organizationId, userId });
}

export function requireConnectorActor(
  organizationId: string,
  userId: string | null | undefined
): ConnectorActor {
  const actor = connectorActor(organizationId, userId);
  if (!actor) {
    throw new Error("connector_actor_required");
  }
  return actor;
}
