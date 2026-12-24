import {
  callerOrganizationId,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import {
  deleteAsset,
  inspectUploadedAudio,
  StudioError,
} from "@/lib/studio/media";

async function POSTHandler(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }
  const { id } = await context.params;
  try {
    return json({
      asset: await inspectUploadedAudio(callerOrganizationId(caller), id),
    });
  } catch (error) {
    if (error instanceof StudioError) {
      return json(
        { error: error.code },
        error.code === "asset_not_found"
          ? 404
          : error.code === "asset_bytes_missing"
            ? 410
            : 422
      );
    }
    return json({ error: "inspect_failed" }, 500);
  }
}

async function DELETEHandler(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }
  const { id } = await context.params;
  try {
    await deleteAsset(callerOrganizationId(caller), id);
    return json({ deleted: true });
  } catch (error) {
    if (error instanceof StudioError) {
      return json(
        { error: error.code },
        error.code === "upload_grant_active" ? 409 : 404
      );
    }
    return json({ error: "delete_failed" }, 500);
  }
}

export const DELETE = withCommanderTenant(DELETEHandler);
export const POST = withCommanderTenant(POSTHandler);
