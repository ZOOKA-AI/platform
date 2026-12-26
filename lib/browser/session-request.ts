// Browser actions are JSON calls from this origin. Reject cross-site form
// submissions, including those from other applications on sibling domains.
export function acceptsBrowserAction(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const type = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  return type === "application/json" && (!site || site === "same-origin");
}
