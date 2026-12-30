import { z } from "zod";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  claimToolApproval,
  getChatById,
  getMessagesByChatId,
} from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { uuidSchema } from "@/lib/validation/chat";

const denial = z.strictObject({
  messageId: uuidSchema,
  toolCallId: z.string().min(1).max(512),
  approvalId: z.string().min(1).max(512),
});
const storedTool = z.object({
  type: z.string().startsWith("tool-"),
  toolCallId: z.string(),
  state: z.string(),
  approval: z.object({ id: z.string(), approved: z.boolean().optional() }),
});
const empty = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

// Denial only. No tools, model, quota reservation or user-supplied tool inputs.
// Read the current card from the chat owner's workspace and update that row
// only when the exact snapshot is still current.
async function deny(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const workspace = await getWorkspaceContext();
  const userId = workspace?.session?.user?.id;
  if (!workspace || !userId) {
    return empty(401);
  }
  const origin = request.headers.get("origin");
  if (
    (origin && origin !== new URL(request.url).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return empty(403);
  }
  const { id } = await ctx.params;
  if (
    !uuidSchema.safeParse(id).success ||
    request.headers.get("content-type")?.split(";")[0].trim() !==
      "application/json"
  ) {
    return empty(400);
  }
  if (Number(request.headers.get("content-length")) > 4096) {
    return empty(413);
  }
  const parsed = denial.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return empty(400);
  }
  const { organizationId } = workspace;
  const scope = { id, organizationId };
  const chat = await getChatById(scope);
  if (!chat || chat.userId !== userId) {
    return empty(403);
  }
  const { messageId, toolCallId, approvalId } = parsed.data;
  // A sibling can be declined simultaneously. Re-read once on a conflict,
  // never overwrite or reverse a completed or in-flight decision.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [row] = await getMessagesByChatId({
      ...scope,
      viewerId: userId,
      latestOnly: true,
    });
    if (
      row?.role !== "assistant" ||
      row.id !== messageId ||
      !Array.isArray(row.parts)
    ) {
      return empty(409);
    }
    const parts: unknown[] = row.parts;
    const boundary = parts.findLastIndex(
      (p) =>
        typeof p === "object" &&
        p !== null &&
        "type" in p &&
        p.type === "step-start"
    );
    const matches = parts.flatMap((part, index) => {
      const tool = storedTool.safeParse(part);
      return tool.success &&
        (tool.data.approval.id === approvalId ||
          tool.data.toolCallId === toolCallId)
        ? [{ index, tool: tool.data }]
        : [];
    });
    const match = matches[0];
    if (
      matches.length !== 1 ||
      !match ||
      match.index <= boundary ||
      match.tool.type === "tool-updateDocument" ||
      match.tool.toolCallId !== toolCallId ||
      match.tool.approval.id !== approvalId
    ) {
      return empty(409);
    }
    if (
      match.tool.state === "output-denied" &&
      match.tool.approval.approved === false
    ) {
      return empty(204);
    }
    if (
      match.tool.state !== "approval-requested" ||
      match.tool.approval.approved !== undefined
    ) {
      return empty(409);
    }
    const claimed = parts.slice();
    claimed[match.index] = {
      ...(parts[match.index] as object),
      state: "output-denied",
      approval: { id: approvalId, approved: false },
    };
    if (
      await claimToolApproval({
        chatId: id,
        organizationId,
        userId,
        messageId,
        expected: parts,
        claimed,
      })
    ) {
      return empty(204);
    }
  }
  return empty(409);
}
export const PATCH = withRequestTenantHandler(deny);
