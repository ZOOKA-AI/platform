/**
 * Shapes shared by the admin control API and the panel that renders it.
 *
 * Kept out of `lib/admin/control.ts` because that module is `server-only`: a client component may
 * import these types, and importing them from the server module would drag the database in with them.
 */
export type ServiceState =
  "operational" | "degraded" | "unavailable" | "unknown";

export interface ApprovalRow {
  id: string;
  reason: string;
  organizationId: string;
  taskTitle: string | null;
  requestedBy: string | null;
  createdAt: string;
}

export interface EventRow {
  id: string;
  action: string;
  target: string | null;
  outcome: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}

export interface EmergencyState {
  engaged: boolean;
  /** False when the PlatformFlag table is missing, so the panel can say why it cannot be trusted. */
  configured: boolean;
  reason: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  detail: string | null;
}

export interface ControlSurface {
  readAt: string;
  environment: string;
  emergency: EmergencyState;
  approvals: ApprovalRow[];
  events: EventRow[];
}
