import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { auth } from "@/app/(auth)/auth";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { studioProject } from "@/lib/db/schema";

async function GETImpl(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ projects: [] });
  }

  const displayed = request.headers.get("x-displayed-workspace");
  if (
    displayed !== null &&
    (context.user.type !== "regular" || displayed !== context.organizationId)
  ) {
    return NextResponse.json({ error: "workspace_changed" }, { status: 409 });
  }

  const projects = await db
    .select()
    .from(studioProject)
    .where(eq(studioProject.organizationId, context.organizationId))
    .orderBy(studioProject.updatedAt);
  return NextResponse.json(
    { projects },
    { headers: { "cache-control": "no-store" } }
  );
}

async function POSTImpl(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "No workspace" }, { status: 400 });
  }

  const displayed = request.headers.get("x-displayed-workspace");
  if (
    displayed !== null &&
    (context.user.type !== "regular" || displayed !== context.organizationId)
  ) {
    return NextResponse.json({ error: "workspace_changed" }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body.name !== "string" || typeof body.html !== "string") {
    return NextResponse.json({ error: "invalid_project" }, { status: 400 });
  }
  const { name, html } = body;
  if (!name || !html) {
    return NextResponse.json(
      { error: "name and html required" },
      { status: 400 }
    );
  }

  const cleanName = String(name).slice(0, 200);

  // Saving the same project again should update its row, not pile up copies.
  const [existing] = await db
    .select({ id: studioProject.id })
    .from(studioProject)
    .where(
      and(
        eq(studioProject.organizationId, context.organizationId),
        eq(studioProject.name, cleanName)
      )
    )
    .limit(1);

  // The workspace editor sends the exact revision loaded for this name.
  // An old tab or a new template must never replace a different draft.
  if (displayed !== null && (existing?.id ?? null) !== body.baseId) {
    return NextResponse.json({ error: "project_changed" }, { status: 409 });
  }
  if (existing) {
    if (displayed !== null && typeof body.baseHtml !== "string") {
      return NextResponse.json({ error: "missing_revision" }, { status: 409 });
    }
    const [updated] = await db
      .update(studioProject)
      .set({ html: String(html), updatedAt: new Date() })
      .where(
        and(
          eq(studioProject.id, existing.id),
          eq(studioProject.organizationId, context.organizationId),
          displayed === null ? undefined : eq(studioProject.html, body.baseHtml)
        )
      )
      .returning();
    if (!updated) {
      return NextResponse.json({ error: "project_changed" }, { status: 409 });
    }
    return NextResponse.json({ project: updated });
  }

  const [project] = await db
    .insert(studioProject)
    .values({
      organizationId: context.organizationId,
      name: cleanName,
      html: String(html),
    })
    .returning();
  return NextResponse.json({ project });
}

// Tenant-scoped wrappers: query work runs inside the caller's tenant transaction.
export const GET = withRequestTenantHandler(GETImpl);
export const POST = withRequestTenantHandler(POSTImpl);
