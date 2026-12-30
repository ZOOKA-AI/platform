import { NextResponse } from "next/server";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { isGoogleDriveConfigured } from "@/lib/integrations/google-drive/server";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { requireWorkspaceRole } from "@/lib/auth/workspace";

/**
 * Lightweight read-only answer to "which accounts have I connected?"
 * for UI that is not a server component, such as the
 * studio integration cards. Read-only: it never starts an OAuth flow.
 *
 * `connected` only lists credentials that work right now; anything that was
 * connected but must be re-authorised is reported in `needsReconnect`.
 */
export async function GET() {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { connected: [], needsReconnect: [] },
      { status: 401, headers: { "cache-control": "no-store" } }
    );
  }

  const status = await getLiveIntegrationStatus(context.organizationId, {
    googleConfigured: isGoogleDriveConfigured(),
    runDb: integrationDbPhases({
      organizationId: context.organizationId,
      userId: context.user.id,
    }),
  });

  return NextResponse.json(
    {
      connected: [...status.connected],
      needsReconnect: [...status.needsReconnect],
      invalidCredentials: [...(status.invalidCredentials ?? [])],
    },
    { headers: { "cache-control": "no-store" } }
  );
}
