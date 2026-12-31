import { NextResponse } from "next/server";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { unlinkAgentChannel } from "@/lib/db/agent-channels";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";

async function DELETEImpl(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (context.role !== "owner" && context.role !== "admin") {
    return NextResponse.json(
      { error: "owner_or_admin_required" },
      { status: 403 }
    );
  }
  if (
    request.headers.get("x-displayed-organization-id") !==
    context.organizationId
  ) {
    return NextResponse.json(
      { error: "workspace_selection_changed" },
      { status: 409 }
    );
  }
  const { id } = await ctx.params;
  const removed = await unlinkAgentChannel(context.organizationId, id);
  if (!removed) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

export const DELETE = withRequestTenantHandler(DELETEImpl);
