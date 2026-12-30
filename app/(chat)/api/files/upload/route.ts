import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { NextResponse } from "next/server";

import { getWorkspaceContext } from "@/lib/auth/workspace";
import { blobPathToUrl } from "@/lib/blob-path";
import {
  knowledgeUploadUrl,
  saveKnowledgeUpload,
} from "@/lib/db/knowledge-uploads";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import {
  detectImageType,
  decodeKnowledgeText,
  INLINE_FALLBACK_MAX_BYTES,
  MAX_KNOWLEDGE_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  safeUploadName,
  uploadErrorMessage,
} from "@/lib/uploads";

/**
 * Private image upload and workspace knowledge document ingestion.
 *
 * Security:
 * - Only signed-in workspace members may upload.
 * - Images require matching magic bytes; TXT and Markdown require valid UTF-8.
 * - Text is saved under the signed-in workspace, with a server-generated document id.
 * - The stored name is sanitised (no path separators, no traversal) and the
 *   blob gets a random suffix so one upload can never overwrite another.
 *
 * If storage is unavailable, only tiny images are returned inline.
 */
export async function POST(request: Request) {
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json(
      { error: uploadErrorMessage("unauthorized", request) },
      { status: 401 }
    );
  }

  let file: File | null = null;
  try {
    const formData = await request.formData();
    const value = formData.get("file");
    file = value instanceof File ? value : null;
  } catch {
    return NextResponse.json(
      { error: uploadErrorMessage("bad_request", request) },
      { status: 400 }
    );
  }

  if (!file || file.size === 0) {
    return NextResponse.json(
      { error: uploadErrorMessage("missing", request) },
      { status: 400 }
    );
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: uploadErrorMessage("too_large", request) },
      { status: 413 }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectImageType(bytes);
  if (!detected && /\.(txt|md)$/i.test(file.name)) {
    if (file.size > MAX_KNOWLEDGE_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: uploadErrorMessage("text_too_large", request) },
        { status: 413 }
      );
    }
    const mediaType = file.type.toLowerCase().split(";")[0].trim();
    if (
      mediaType &&
      ![
        "text/plain",
        "text/markdown",
        "text/x-markdown",
        "application/octet-stream",
      ].includes(mediaType)
    ) {
      return NextResponse.json(
        { error: uploadErrorMessage("invalid_text", request) },
        { status: 400 }
      );
    }
    const content = decodeKnowledgeText(bytes);
    if (content === null) {
      return NextResponse.json(
        { error: uploadErrorMessage("invalid_text", request) },
        { status: 400 }
      );
    }
    const markdown = /\.md$/i.test(file.name);
    const contentType = markdown ? "text/markdown" : "text/plain";
    const pathname = safeUploadName(file.name, markdown ? "md" : "txt");
    const caller = {
      organizationId: context.organizationId,
      userId: context.user.id,
    };
    const documentId = randomUUID();
    try {
      await runInTenantPhase(caller, () =>
        saveKnowledgeUpload({
          ...caller,
          id: documentId,
          title: pathname,
          content,
          contentType,
        })
      );
    } catch {
      return NextResponse.json(
        { error: uploadErrorMessage("document_unavailable", request) },
        { status: 503 }
      );
    }
    return NextResponse.json({
      documentId,
      pathname,
      url: knowledgeUploadUrl(documentId),
      contentType,
    });
  }
  if (!detected) {
    return NextResponse.json(
      { error: uploadErrorMessage("unsupported_type", request) },
      { status: 415 }
    );
  }

  const name = safeUploadName(file.name, detected.extension);
  const pathname = `${context.organizationId}/${context.user.id}/${name}`;

  try {
    const blob = await put(pathname, Buffer.from(bytes), {
      access: "private",
      addRandomSuffix: true,
      contentType: detected.contentType,
    });
    return NextResponse.json({
      url: blobPathToUrl(blob.pathname),
      pathname: name,
      contentType: detected.contentType,
    });
  } catch (error) {
    console.error("[upload] blob put failed", {
      reason: error instanceof Error ? error.name : "unknown",
      message: error instanceof Error ? error.message.slice(0, 200) : undefined,
    });
  }

  if (bytes.byteLength <= INLINE_FALLBACK_MAX_BYTES) {
    return NextResponse.json({
      url: `data:${detected.contentType};base64,${Buffer.from(bytes).toString("base64")}`,
      pathname: name,
      contentType: detected.contentType,
    });
  }

  return NextResponse.json(
    { error: uploadErrorMessage("storage_unavailable", request) },
    { status: 503 }
  );
}
