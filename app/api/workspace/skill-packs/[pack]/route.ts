import { z } from "zod";
import { json, unauthorized } from "@/lib/agents/auth";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { insertWorkspaceSkillDrafts } from "@/lib/db/skills";
import {
  SKILL_PACKS,
  skillPackDrafts,
} from "@/lib/skills/workspace-skill-packs";
import { validateJson } from "@/lib/validation/api";

const importBody = z.object({ version: z.string().max(20) }).strict();

async function POSTHandler(
  request: Request,
  context: { params: Promise<{ pack: string }> }
) {
  const workspace = await getWorkspaceContext();
  if (!workspace) {
    return unauthorized();
  }
  if (workspace.role !== "owner" && workspace.role !== "admin") {
    return json({ error: "forbidden", reason: "owner_or_admin_required" }, 403);
  }
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return json({ error: "unsupported_media_type" }, 415);
  }
  const { pack: slug } = await context.params;
  if (!Object.hasOwn(SKILL_PACKS, slug)) {
    return json({ error: "skill_pack_not_found" }, 404);
  }
  const pack = SKILL_PACKS[slug as keyof typeof SKILL_PACKS];
  const parsed = await validateJson(request, importBody);
  if (!parsed.ok) {
    return json({ error: "invalid_body", reason: parsed.reason }, 400);
  }

  if (parsed.data.version !== pack.version) {
    return json({ error: "skill_pack_version_changed" }, 409);
  }

  const drafts = skillPackDrafts(pack);
  const imported = await insertWorkspaceSkillDrafts(
    workspace.organizationId,
    workspace.user.id,
    drafts
  );
  const created = new Set(imported);
  return json(
    {
      package: pack.id,
      version: pack.version,
      imported,
      skipped: drafts
        .filter(({ name }) => !created.has(name))
        .map(({ name }) => name),
    },
    imported.length ? 201 : 200
  );
}

export const POST = withRequestTenantHandler(POSTHandler);
