import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { revokeToken } from "@/lib/integrations/tiktok/api";
import {
  deleteTiktokConnection,
  getTiktokAccess,
} from "@/lib/integrations/tiktok/store";

/**
 * Disconnect removes only this person's authorization, and asks TikTok to
 * revoke the token first so the credential dies on their side too.
 */
export async function POST() {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const access = await getTiktokAccess(
    context.organizationId,
    context.user.id,
    runDb
  );
  const revoked = access ? await revokeToken(access.accessToken) : false;
  const removed = await runDb(() =>
    deleteTiktokConnection(context.organizationId, context.user.id)
  );
  if (!removed) {
    return NextResponse.json({ error: "disconnect_failed" }, { status: 503 });
  }
  return NextResponse.json({
    disconnected: removed,
    revokedAtProvider: revoked,
  });
}
