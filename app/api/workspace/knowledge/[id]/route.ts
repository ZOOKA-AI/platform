import { z } from "zod";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  deleteKnowledgeUpload,
  editKnowledgeUpload,
  readKnowledgeUpload,
} from "@/lib/db/knowledge-uploads";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { decodeKnowledgeText, MAX_KNOWLEDGE_UPLOAD_BYTES } from "@/lib/uploads";

interface Params {
  params: Promise<{ id: string }>;
}

async function handle(request: Request, context: Params) {
  const workspace = await getWorkspaceContext();
  if (!workspace) {
    return new Response(null, { status: 401 });
  }
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) {
    return new Response(null, { status: 404 });
  }
  const owner = {
    organizationId: workspace.organizationId,
    userId: workspace.user.id,
  };

  try {
    if (request.method === "GET") {
      const row = await runInTenantPhase(owner, () =>
        readKnowledgeUpload(owner, id)
      );
      if (!row) {
        return new Response(null, { status: 404 });
      }
      return new Response(row.content, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "default-src 'none'; frame-ancestors 'none'",
          "Cache-Control": "private, no-store",
        },
      });
    }
    if (request.method === "DELETE") {
      const removed = await runInTenantPhase(owner, () =>
        deleteKnowledgeUpload(owner, id)
      );
      return new Response(null, { status: removed ? 204 : 404 });
    }
    if (request.method !== "PUT") {
      return new Response(null, { status: 405 });
    }
    if (
      !request.headers
        .get("content-type")
        ?.match(/^text\/(?:plain|markdown)(?:;|$)/i)
    ) {
      return new Response(null, { status: 415 });
    }
    const reader = request.body?.getReader();
    if (!reader) {
      return new Response(null, { status: 400 });
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.length;
      if (size > MAX_KNOWLEDGE_UPLOAD_BYTES) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
    const content = decodeKnowledgeText(Buffer.concat(chunks));
    if (content === null) {
      return new Response(null, { status: 400 });
    }
    const changed = await runInTenantPhase(owner, () =>
      editKnowledgeUpload(owner, id, content)
    );
    return new Response(null, { status: changed ? 204 : 404 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
export const GET = handle;
export const PUT = handle;
export const DELETE = handle;
