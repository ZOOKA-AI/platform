import { z } from "zod";

import {
  callerOrganizationId,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import {
  assertQuota,
  beginAudioUpload,
  listAssets,
  StudioError,
  store,
  usage,
} from "@/lib/studio/media";

/**
 * Uploading and listing the customer's media.
 *
 * The workspace comes from the caller, never from the form. The declared content type must be one we
 * can actually handle, the size is checked against the kind's limit and against the workspace quota,
 * and measurements come from the bytes, not the filename. Failed inspections never enable playback.
 */

const MAX_TOTAL = 220 * 1024 * 1024;
const AudioUploadRequest = z
  .object({
    name: z.string().min(1).max(255),
    mimeType: z.string().max(120),
    bytes: z.number().int().positive(),
  })
  .strict();

function uploadError(error: StudioError) {
  switch (error.code) {
    case "file_too_large":
      return json({ error: error.code }, 413);
    case "quota_exceeded":
      return json({ error: error.code }, 429);
    case "storage_not_configured":
      return json({ error: error.code }, 503);
    case "invalid_storage_quota":
    case "storage_failed":
      return json({ error: error.code }, 500);
    default:
      return json({ error: error.code }, 400);
  }
}

async function GETHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }
  const organizationId = callerOrganizationId(caller);
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  const [assets, used] = await Promise.all([
    listAssets(organizationId, { projectId, limit: 60 }),
    usage(organizationId),
  ]);
  return json({ assets, usage: used });
}

async function POSTHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }
  const organizationId = callerOrganizationId(caller);

  if (
    request.headers.get("content-type")?.split(";")[0].trim() ===
    "application/json"
  ) {
    const parsed = AudioUploadRequest.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      return json({ error: "invalid_upload" }, 400);
    }
    try {
      return json(
        await beginAudioUpload(organizationId, caller.userId, parsed.data),
        201
      );
    } catch (error) {
      if (!(error instanceof StudioError)) {
        return json({ error: "upload_grant_failed" }, 500);
      }
      return uploadError(error);
    }
  }
  const form = await request.formData().catch(() => null);
  if (!form) {
    return json({ error: "invalid_form" }, 400);
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return json({ error: "file_required" }, 400);
  }
  if (file.size > MAX_TOTAL) {
    return json({ error: "file_too_large" }, 413);
  }

  const parsedProject = z.string().uuid().safeParse(form.get("projectId"));
  const projectId = parsedProject.success ? parsedProject.data : null;
  const label =
    typeof form.get("label") === "string"
      ? String(form.get("label")).slice(0, 200)
      : null;

  try {
    await assertQuota(organizationId, file.size);
    const asset = await store({
      organizationId,
      projectId,
      createdBy: caller.userId,
      mimeType: file.type || "application/octet-stream",
      bytes: Buffer.from(await file.arrayBuffer()),
      label,
      fileName: file.name,
    });
    return json({ asset }, 201);
  } catch (error) {
    if (error instanceof StudioError) {
      return uploadError(error);
    }
    return json({ error: "upload_failed" }, 500);
  }
}

export const GET = withCommanderTenant(GETHandler);
export const POST = withCommanderTenant(POSTHandler);
