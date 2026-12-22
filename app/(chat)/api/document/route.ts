import type { ArtifactKind } from "@/components/artifact";
import {
  documentDownload,
  draftFromDocument,
} from "@/lib/artifacts/document-save";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { importScopeStatus } from "@/lib/chat/code-scope";
import {
  deleteDocumentsByIdAfterTimestamp,
  getDocumentById,
  getDocumentsById,
  saveDocument,
} from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { ChatbotError } from "@/lib/errors";
import {
  optionalIntIsValid,
  queryParamIsValid,
  uuidSchema,
} from "@/lib/validation/chat";

async function GETImpl(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const idValid = queryParamIsValid(
    id,
    uuidSchema,
    "id",
    "must be a valid document id"
  );
  if (!idValid.ok) {
    return idValid.response;
  }

  if (!id) {
    return new ChatbotError(
      "bad_request:api",
      "Parameter id is missing"
    ).toResponse();
  }

  const context = await getWorkspaceContext();

  if (!context || importScopeStatus(request, context) === "mismatch") {
    return new ChatbotError("unauthorized:document").toResponse();
  }

  const documents = await getDocumentsById({
    id,
    userId: context.user.id,
    organizationId: context.organizationId,
  });

  const [document] = documents;

  if (!document) {
    return new ChatbotError("not_found:document").toResponse();
  }

  if (searchParams.get("download") === "1") {
    const latest = documents.at(-1);
    if (
      !latest ||
      latest.userId !== context.user.id ||
      latest.organizationId !== context.organizationId
    ) {
      return new ChatbotError("not_found:document").toResponse();
    }
    const { blob, filename } = documentDownload(
      draftFromDocument(latest),
      true
    );
    return new Response(blob, {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  return Response.json(documents, {
    status: 200,
    headers: { "cache-control": "private, no-store" },
  });
}

async function POSTImpl(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const idValid = queryParamIsValid(
    id,
    uuidSchema,
    "id",
    "must be a valid document id"
  );
  if (!idValid.ok) {
    return idValid.response;
  }

  if (!id) {
    return new ChatbotError(
      "bad_request:api",
      "Parameter id is required."
    ).toResponse();
  }

  const context = await getWorkspaceContext();

  if (!context || importScopeStatus(request, context) === "mismatch") {
    return new ChatbotError("not_found:document").toResponse();
  }

  const {
    content,
    title,
    kind,
  }: { content: string; title: string; kind: ArtifactKind } =
    await request.json();

  const current = await getDocumentById({
    id,
    organizationId: context.organizationId,
  });
  if (current && current.userId !== context.user.id) {
    return new ChatbotError("not_found:document").toResponse();
  }
  const document = await saveDocument({
    id,
    content,
    title,
    kind,
    userId: context.user.id,
    organizationId: context.organizationId,
  });

  return Response.json(document, {
    status: 200,
    headers: { "cache-control": "private, no-store" },
  });
}

async function DELETEImpl(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const idValid = queryParamIsValid(
    id,
    uuidSchema,
    "id",
    "must be a valid document id"
  );
  if (!idValid.ok) {
    return idValid.response;
  }
  const timestamp = searchParams.get("timestamp");
  const timestampValid = optionalIntIsValid(timestamp, "timestamp");
  if (!timestampValid.ok) {
    return timestampValid.response;
  }

  if (!id) {
    return new ChatbotError(
      "bad_request:api",
      "Parameter id is required."
    ).toResponse();
  }

  if (!timestamp) {
    return new ChatbotError(
      "bad_request:api",
      "Parameter timestamp is required."
    ).toResponse();
  }

  const context = await getWorkspaceContext();

  if (!context) {
    return new ChatbotError("unauthorized:document").toResponse();
  }

  const documents = await getDocumentsById({
    id,
    userId: context.user.id,
    organizationId: context.organizationId,
  });

  const [document] = documents;

  if (!document) {
    return new ChatbotError("not_found:document").toResponse();
  }

  const documentsDeleted = await deleteDocumentsByIdAfterTimestamp({
    id,
    timestamp: new Date(Number(timestamp)),
    userId: context.user.id,
    organizationId: context.organizationId,
  });

  return Response.json(documentsDeleted, { status: 200 });
}

// Tenant-scoped wrappers: query work runs inside the caller's tenant transaction.
export const GET = withRequestTenantHandler(GETImpl);
export const POST = withRequestTenantHandler(POSTImpl);
export const DELETE = withRequestTenantHandler(DELETEImpl);
