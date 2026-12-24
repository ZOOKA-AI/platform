import {
  callerOrganizationId,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { studioFileResponse } from "@/lib/studio/asset-file";
import { getReadyAsset, StudioError } from "@/lib/studio/media";

/**
 * The bytes, for the workspace that owns them.
 *
 * The path is read from the row, never from the URL, and the row must belong to the caller's
 * workspace. Another workspace's id is a 404, the same answer as an id that never existed.
 */

async function GETHandler(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }
  const { id } = await context.params;

  try {
    const asset = await getReadyAsset(callerOrganizationId(caller), id);
    return await studioFileResponse(asset, request);
  } catch (error) {
    if (error instanceof StudioError) {
      // A legacy row whose local file did not survive a redeploy is gone, not "not found".
      const status =
        error.code === "asset_not_found"
          ? 404
          : error.code === "asset_bytes_missing"
            ? 410
            : 409;
      return json({ error: error.code }, status);
    }
    return json({ error: "read_failed" }, 500);
  }
}

export const GET = withCommanderTenant(GETHandler);
