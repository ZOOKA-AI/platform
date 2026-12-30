import {
  callerOrganizationId,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { ensureLiveBrowser } from "@/lib/browser/resume";
import { browserRuntime } from "@/lib/browser/runtime";
import { getSession, sessionTarget } from "@/lib/browser/sessions";

/**
 * A fresh frame of the live session.
 *
 * This is what "live view" honestly means here: a real screenshot taken from the running browser at
 * request time, not a stored picture replayed and not a simulated cursor. When no browser is
 * attached the route says so instead of serving an old frame, so the interface cannot show a live
 * session that has ended.
 */

async function GETHandler(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }
  const organizationId = callerOrganizationId(caller);
  const { id } = await context.params;

  const session = await getSession(organizationId, id, caller.userId);
  if (!session || session.ownerId !== caller.userId) {
    return json({ error: "not_found" }, 404);
  }
  if (session.status === "stopping") {
    return json({ error: "termination_unconfirmed" }, 423);
  }
  if (
    !["ready", "running", "paused", "taken_over"].includes(session.status) ||
    !(new Date(session.expiresAt).getTime() > Date.now())
  ) {
    return json({ error: "session_ended" }, 410);
  }
  const resumed = await ensureLiveBrowser({
    sessionId: id,
    organizationId,
    lookupBinding: () => sessionTarget(organizationId, id, caller.userId),
  });
  if (resumed.ok === false) {
    return json({ error: "no_live_browser", reason: resumed.code }, 409);
  }

  const generation = await sessionTarget(organizationId, id, caller.userId);
  if (!generation || !browserRuntime().has(id, organizationId, generation)) {
    return json({ error: "session_changed" }, 409);
  }
  const frame = await browserRuntime().frame(id, organizationId);
  if (frame.ok === false) {
    return json({ error: "frame_unavailable", reason: frame.code }, 409);
  }
  const latest = await getSession(organizationId, id, caller.userId);
  if (
    !latest ||
    latest.ownerId !== caller.userId ||
    latest.status !== session.status ||
    latest.controlHolder !== session.controlHolder ||
    new Date(latest.expiresAt).getTime() <= Date.now() ||
    generation !== (await sessionTarget(organizationId, id, caller.userId)) ||
    !browserRuntime().has(id, organizationId, generation)
  ) {
    return json({ error: "session_changed" }, 409);
  }
  return new Response(new Uint8Array(frame.data), {
    status: 200,
    headers: {
      "content-type": "image/png",
      "cache-control": "private, no-store",
      "cross-origin-resource-policy": "same-origin",
      "x-browser-generation": generation,
      "x-browser-status": session.status,
      "x-browser-holder": session.controlHolder,
    },
  });
}

export const GET = withCommanderTenant(GETHandler);
