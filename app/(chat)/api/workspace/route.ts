import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { updateWorkspaceName } from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { WORKSPACE_NAME_MAX, WORKSPACE_NAME_MIN } from "@/lib/workspace-name";

const renameSchema = z.object({
  name: z.string().trim().min(WORKSPACE_NAME_MIN).max(WORKSPACE_NAME_MAX),
  displayedOrganizationId: z.string().optional(),
});

async function PATCHImpl(request: Request) {
  const context = await requireWorkspaceRole("admin");
  if (!context) {
    return NextResponse.json(
      { error: "Workspace admin access required" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const parsed = renameSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: `Name must be between ${WORKSPACE_NAME_MIN} and ${WORKSPACE_NAME_MAX} characters`,
      },
      { status: 400 }
    );
  }

  // The displayed workspace is a precondition, not an authorization source.
  // Never silently fall back to another membership after a stale selection.
  const selectedWorkspace = (await cookies()).get("active-workspace")?.value;
  if (
    parsed.data.displayedOrganizationId !== context.organizationId ||
    (selectedWorkspace !== undefined &&
      selectedWorkspace !== context.organizationId)
  ) {
    return NextResponse.json(
      { error: "workspace_selection_changed" },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }

  await updateWorkspaceName({
    organizationId: context.organizationId,
    name: parsed.data.name,
  });

  return NextResponse.json({ name: parsed.data.name });
}

// Tenant-scoped wrappers: query work runs inside the caller's tenant transaction.
export const PATCH = withRequestTenantHandler(PATCHImpl);
