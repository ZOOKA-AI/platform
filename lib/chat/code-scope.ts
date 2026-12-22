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
