import {
  createUIMessageStream,
  JsonToSseTransformStream,
  UI_MESSAGE_STREAM_HEADERS,
} from "ai";
import { after } from "next/server";
import { createResumableStreamContext } from "resumable-stream";

import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  getChatById,
  getMessagesByChatId,
  getStreamIdsByChatId,
} from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { ChatbotError } from "@/lib/errors";
import { redisUrl } from "@/lib/redis-url";
import { convertToUIMessages } from "@/lib/utils";
import { uuidSchema as idSchema } from "@/lib/validation/chat";

/**
 * Reconnecting to a reply after a reload or a dropped connection.
 *
 * This route used to answer 204 always, so a reply the server finished and saved stayed invisible
 * until a second manual reload (preview test 2026-12-12: about 2,900 characters lost behind
 * "the reply was interrupted"). It now does, in order:
 *
 * 1. With Redis (REDIS_URL or KV_URL), resume the live stream of the chat's latest reply.
 * 2. Without a live stream, hand over the reply the server already saved, as `data-appendMessage`,
 *    which the client's auto-resume hook puts in place.
 * 3. `?recover=1` returns that saved reply as JSON, for the client's bounded polling after an
 *    interruption while the server is still finishing.
 *
 * Only the chat's owner, inside their workspace, can read it. Nothing here calls a model.
 */

export const maxDuration = 300;

/** A saved reply counts as "the one being waited for" only when it is the chat's last message. */
function latestAssistantReply(
  rows: Awaited<ReturnType<typeof getMessagesByChatId>>
) {
  const last = rows.at(-1);
  return last && last.role === "assistant" ? last : null;
}

function streamContext() {
  if (!redisUrl()) {
    return null;
  }
  try {
    return createResumableStreamContext({ waitUntil: after });
  } catch {
    return null;
  }
}

async function GETImpl(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return new ChatbotError(
      "bad_request:api",
      "Parameter id must be a valid chat id"
    ).toResponse();
  }
  const workspaceContext = await getWorkspaceContext();
  if (!workspaceContext?.session?.user) {
    return new ChatbotError("unauthorized:chat").toResponse();
  }
  const chat = await getChatById({
    id,
    organizationId: workspaceContext.organizationId,
  });
  if (!chat) {
    return new ChatbotError("not_found:chat").toResponse();
  }
  if (chat.userId !== workspaceContext.session.user.id) {
    return new ChatbotError("forbidden:chat").toResponse();
  }

  const params = new URL(request.url).searchParams;
  const recover = params.get("recover") === "1";
  const turnId = params.get("turnId");
  if (turnId !== null && !idSchema.safeParse(turnId).success) {
    return new ChatbotError("bad_request:api", "Invalid turn id").toResponse();
  }
  const rows = await getMessagesByChatId({
    id,
    organizationId: workspaceContext.organizationId,
    viewerId: workspaceContext.session.user.id,
  });
  const turn = rows.findLast((row) => row.role === "user");
  // The browser might have a different latest turn from another tab. Never
  // substitute the other turn's saved reply (or its live Redis stream).
  if (turnId !== null && turn?.id !== turnId) {
    return new Response(null, {
      status: 409,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const saved = latestAssistantReply(rows);
  if (!recover && !saved) {
    const context = streamContext();
    if (context) {
      try {
        const streamIds = await getStreamIdsByChatId({
          chatId: id,
          since: turn?.createdAt,
          organizationId: workspaceContext.organizationId,
        });
        const recent = streamIds.at(-1);
        const live = recent ? await context.resumeExistingStream(recent) : null;
        if (live) {
          return new Response(live.pipeThrough(new TextEncoderStream()), {
            headers: UI_MESSAGE_STREAM_HEADERS,
          });
        }
      } catch {
        // Redis or the stream table is unavailable: fall through to the saved reply.
      }
    }
  }

  if (recover) {
    return Response.json(
      {
        turnId: turn?.id,
        message: saved ? convertToUIMessages([saved as never])[0] : null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
  if (!saved) {
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const [message] = convertToUIMessages([saved as never]);
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({
        type: "data-appendMessage",
        data: JSON.stringify(message),
        transient: true,
      });
    },
  });
  return new Response(
    stream
      .pipeThrough(new JsonToSseTransformStream())
      .pipeThrough(new TextEncoderStream()),
    {
      headers: UI_MESSAGE_STREAM_HEADERS,
    }
  );
}

export const GET = withRequestTenantHandler(GETImpl);
