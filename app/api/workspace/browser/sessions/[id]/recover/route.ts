import {
  callerOrganizationId,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { acceptsBrowserAction } from "@/lib/browser/session-request";
import {
  BrowserControlError,
  type Caller,
  getSession,
  recoverSession,
} from "@/lib/browser/sessions";

/**
 * Bring a session back after its browser died.
 *
 * The customer asks for recovery explicitly; nothing relaunches behind their back. A second request
 * while a recovery is running is refused with a distinct code rather than starting a second browser.
 */

async function POSTHandler(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!acceptsBrowserAction(request)) {
    return json({ error: "invalid_origin_or_content" }, 403);
  }
  const caller = await resolveCaller(request);
  if (!caller || caller.kind !== "owner") {
    return unauthorized();
  }

  const { id } = await context.params;
  const session = await getSession(
    callerOrganizationId(caller),
    id,
    caller.userId
  );
  if (!session || session.ownerId !== caller.userId) {
    return json({ error: "not_found" }, 404);
  }
  const scoped: Caller = {
    userId: caller.userId,
    organizationId: callerOrganizationId(caller),
    role: caller.role,
  };

  try {
    const result = await recoverSession({ caller: scoped, sessionId: id });
    return json({ session: result.session, navigatedTo: result.navigatedTo });
  } catch (error) {
    if (error instanceof BrowserControlError) {
      const status =
        error.code === "session_not_found"
          ? 404
          : error.code === "not_session_owner"
            ? 403
            : 409;
      return json({ error: error.code }, status);
    }
    return json({ error: "recovery_failed" }, 500);
  }
}

export const POST = withCommanderTenant(POSTHandler);
