import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { disconnectGoogleDrive } from "@/lib/integrations/google-drive/server";

export async function DELETE() {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Sign in to manage your own account." },
      {
        status: 403,
      }
    );
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const result = await disconnectGoogleDrive(
    context.organizationId,
    context.user.id,
    runDb
  );
  return NextResponse.json(result);
}
