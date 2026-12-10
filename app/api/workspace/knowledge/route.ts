import { z } from "zod";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { listKnowledgeUploads } from "@/lib/db/knowledge-uploads";
import { runInTenantPhase } from "@/lib/db/tenant-client";

export async function GET(request: Request) {
  const workspace = await getWorkspaceContext();
  if (!workspace) {
    return new Response(null, { status: 401 });
  }
  const owner = {
    organizationId: workspace.organizationId,
    userId: workspace.user.id,
  };
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !z.uuid().safeParse(before).success) {
    return new Response(null, { status: 400 });
  }
  try {
    const page = await runInTenantPhase(owner, () =>
      listKnowledgeUploads(owner, before)
    );
    return Response.json(page, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
