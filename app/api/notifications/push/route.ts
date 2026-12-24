import { createThrottle } from "@/lib/auth/throttle";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { issuePushTicket, pushSettings } from "@/lib/notifications/push-server";

const issueLimit = createThrottle({ limit: 12, windowMs: 60_000 });
function reply(body: object, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
async function currentActor() {
  const context = await getWorkspaceContext();
  return context?.user.type === "regular"
    ? { userId: context.user.id, organizationId: context.organizationId }
    : null;
}

export async function GET() {
  const actor = await currentActor();
  return actor ? reply(pushSettings(actor)) : reply({ configured: false }, 401);
}

// A subscription endpoint is a capability. Return only a short-lived sealed
// ticket, and never retain addresses in the database or chat history.
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return reply({ error: "origin" }, 403);
  }
  const actor = await currentActor();
  if (!actor) {
    return reply({ error: "unauthorized" }, 401);
  }
  const settings = pushSettings(actor);
  if (!settings.configured) {
    return reply({ error: "disabled" }, 503);
  }
  if (!issueLimit.check(actor.userId).allowed) {
    return reply({ error: "limited" }, 429);
  }
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
    "application/json"
  ) {
    return reply({ error: "json_required" }, 415);
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return reply({ error: "invalid_subscription" }, 400);
  }
  try {
    const parts: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return reply({ error: "too_large" }, 413);
      }
      parts.push(value);
    }
    const payload = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (payload?.scope !== settings.scope) {
      return reply({ error: "scope_changed" }, 409);
    }
    const bound = issuePushTicket(actor, payload.endpoint, payload.scope);
    if (bound) {
      return reply(bound);
    }
  } catch {
    // An invalid request must never echo the submitted subscription.
  }
  return reply({ error: "invalid_subscription" }, 400);
}
