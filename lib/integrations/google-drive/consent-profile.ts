export type GoogleConsentProfile =
  | "workspace"
  | "workspace-read"
  | "drive"
  | "gmail"
  | "gmail-read"
  | "calendar";

/** The same permission selection contract is used by the OAuth route and UI. */
export function requestedGoogleConsent(
  params: URLSearchParams
): GoogleConsentProfile | null {
  const product = params.get("product");
  const access = params.get("access");
  if (
    params.getAll("product").length > 1 ||
    params.getAll("access").length > 1 ||
    (access !== null && access !== "read" && access !== "full")
  ) {
    return null;
  }
  switch (product) {
    case null:
      return access === "read" ? "workspace-read" : "workspace";
    case "drive":
      return "drive";
    case "gmail":
      return access === "read" ? "gmail-read" : "gmail";
    case "calendar":
      return access === "read" ? null : "calendar";
    default:
      return null;
  }
}

/** Only classify valid, local Workspace handoffs, never unrelated links. */
export function googleWorkspaceHandoffProfile(
  href: string
): GoogleConsentProfile | null {
  const path = "/api/integrations/google-drive/connect";
  if ((href !== path && !href.startsWith(`${path}?`)) || href.includes("#")) {
    return null;
  }
  return requestedGoogleConsent(new URLSearchParams(href.slice(path.length)));
}
