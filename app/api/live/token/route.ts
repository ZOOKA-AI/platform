import { randomUUID } from "node:crypto";

import { z } from "zod";

import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getChatById } from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import {
  createAccessToken,
  readLiveConfig,
  roomNameFor,
} from "@/lib/live/token";

/**
 * Mint a room token for the signed-in member of this workspace.
 *
 * Three rules are load-bearing. The room is built from the session's workspace, never from the
 * request, so a member cannot ask for another tenant's room. The participant identity is unique
 * per connection, because the media server drops an existing participant when a second one joins
 * with the same identity - the same member on a phone and a laptop must not evict each other.
 * And when the media server is not configured the answer is 503 with `configured: false`,
 * because a client that receives a token-shaped object would draw a live session that does not
 * exist.
 */

export const maxDuration = 15;

const chatIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const bodySchema = z
  .object({
    slug: z.string().trim().min(1).max(40),
  })
  .strict();

async function POSTHandler(request: Request) {
  const context = await getWorkspaceContext();
  if (!context) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  // A tab can outlive a workspace switch. Do not join the new workspace's room.
  if (
    /^ws-[a-f0-9-]{36}$/.test(parsed.data.slug) &&
    (context.user.type !== "regular" ||
      parsed.data.slug !== `ws-${context.organizationId}`)
  ) {
    return Response.json({ error: "workspace_changed" }, { status: 409 });
  }
  const config = readLiveConfig();
  if (!config.configured) {
    return Response.json(
      { configured: false, reason: config.reason },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  let room: string;
  try {
    room = roomNameFor(context.organizationId, parsed.data.slug);
  } catch {
    return Response.json({ error: "invalid_room" }, { status: 400 });
  }

  if (chatIdPattern.test(parsed.data.slug)) {
    const chat = await getChatById({
      id: parsed.data.slug,
      organizationId: context.organizationId,
    });
    if (chat?.visibility === "private" && chat.userId !== context.user.id) {
      return Response.json({ error: "forbidden_chat" }, { status: 403 });
    }
    // New chats have no row until the first message. Until then the room is
    // personal, and saving it as private keeps the same room across devices.
    if (!chat || chat.visibility === "private") {
      room = `${room}__user_${context.user.id}`;
    }
  }

  const { token, expiresAt } = createAccessToken({
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    room,
    // One connection, one identity: `${user}` alone would evict the same member's other device.
    identity: `${context.user.id}:${randomUUID().slice(0, 8)}`,
    name: context.user.name ?? context.user.email ?? undefined,
  });

  return Response.json(
    {
      configured: true,
      transport: "livekit",
      url: config.url,
      room,
      token,
      expiresAt,
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export const POST = withRequestTenantHandler(POSTHandler);
