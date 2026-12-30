import { NextResponse } from "next/server";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { probeIntegration } from "@/lib/integrations/connectors/probe";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { requireWorkspaceRole } from "@/lib/auth/workspace";

/**
 * Run the real check for one integration, on the tenant's own credential.
 *
 * POST only: a GET would let a link or a prefetch fire provider calls. The
 * Only a signed-in member may test their own account. The probe enforces the
 * same actor boundary, audit and monthly read allowance as connector reads.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const result = await probeIntegration({
    workspaceId: context.organizationId,
    providerId: provider,
    userId: context.user.id,
    runDb: integrationDbPhases({
      organizationId: context.organizationId,
      userId: context.user.id,
    }),
  });

  const status = result.code === "not_connected" ? 409 : result.ok ? 200 : 502;
  return NextResponse.json(result, {
    status,
    headers: { "cache-control": "no-store" },
  });
}
