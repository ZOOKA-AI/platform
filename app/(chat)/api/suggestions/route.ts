import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getSuggestionsByDocumentId } from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { ChatbotError } from "@/lib/errors";
import { queryParamIsValid, uuidSchema } from "@/lib/validation/chat";

async function GETImpl(request: Request) {
  const { searchParams } = new URL(request.url);
  const documentId = searchParams.get("documentId");
  const documentIdValid = queryParamIsValid(
    documentId,
    uuidSchema,
    "documentId",
    "must be a valid document id"
  );
  if (!documentIdValid.ok) {
    return documentIdValid.response;
  }

  if (!documentId) {
    return new ChatbotError(
      "bad_request:api",
      "Parameter documentId is required."
    ).toResponse();
  }

  const context = await getWorkspaceContext();

  if (!context) {
    return new ChatbotError("unauthorized:suggestions").toResponse();
  }

  const suggestions = await getSuggestionsByDocumentId({
    documentId,
    organizationId: context.organizationId,
    userId: context.user.id,
  });

  const [suggestion] = suggestions;

  if (!suggestion) {
    return Response.json([], { status: 200 });
  }

  return Response.json(suggestions, { status: 200 });
}

// Tenant-scoped wrappers: query work runs inside the caller's tenant transaction.
export const GET = withRequestTenantHandler(GETImpl);
