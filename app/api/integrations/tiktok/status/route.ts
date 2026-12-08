import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { isTiktokConfigured, tiktokRedirectUri } from "@/lib/integrations/tiktok/config";
import {
  getTiktokConnectionView,
  isTiktokStorageKeyPresent,
  listUploads,
} from "@/lib/integrations/tiktok/store";

/**
 * Read-only view of the caller's own TikTok connection.
 * Tokens never appear in a response: only the account they belong to.
 */
export async function GET() {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  const [view, uploads] = await runDb(() => Promise.all([
    getTiktokConnectionView(context.organizationId, context.user.id),
    listUploads(context.organizationId, context.user.id, 10),
  ]));
  return NextResponse.json({
    configured: isTiktokConfigured() && isTiktokStorageKeyPresent(),
    redirectUri: tiktokRedirectUri(),
    connection: view,
    uploads,
    scope: "user",
  }, { headers: { "cache-control": "no-store" } });
}
