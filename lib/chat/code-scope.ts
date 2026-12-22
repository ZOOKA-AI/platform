// The active workspace can change in another tab. These optional preconditions
// never grant access. The authenticated session determines the actual owner.
export interface ImportScope {
  userId: string;
  organizationId: string;
}

export function codeScopeHeaders(scope: ImportScope) {
  return {
    "x-zooka-document-author": scope.userId,
    "x-zooka-document-workspace": scope.organizationId,
  };
}

export function importScopeStatus(
  request: Request,
  context: { user: { id: string; type?: string }; organizationId: string }
) {
  const author = request.headers.get("x-zooka-document-author");
  const workspace = request.headers.get("x-zooka-document-workspace");
  if (author === null && workspace === null) {
    return "ordinary";
  }
  return author &&
    workspace &&
    context.user.type !== "guest" &&
    author === context.user.id &&
    workspace === context.organizationId
    ? "match"
    : "mismatch";
}

// Regenerate reuses the user turn id but not the per-send options. Retain only
// scope identifiers in memory, never the source text or a persistent credential.
export function restoreCodeScope(
  scopes: Map<string, ImportScope>,
  turnId: string,
  headers: Headers
) {
  const author = headers.get("x-zooka-document-author");
  const workspace = headers.get("x-zooka-document-workspace");
  const previous = scopes.get(turnId);
  if (previous) {
    for (const [key, value] of Object.entries(codeScopeHeaders(previous))) {
      headers.set(key, value);
    }
  } else if (author && workspace) {
    scopes.set(turnId, { userId: author, organizationId: workspace });
  }
}

export function hasCodeScope(headers: Headers) {
  return (
    headers.has("x-zooka-document-author") ||
    headers.has("x-zooka-document-workspace")
  );
}
