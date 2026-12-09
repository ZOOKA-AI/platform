/**
 * CSRF state + PKCE for the growth connector.
 *
 * Growth uses the shared Google signer and PKCE helpers with its own cookies.
 * Its callback binds the organization and user; Growth requests a fixed set
 * of scopes and has no selectable Workspace product.
 */
import {
  createGoogleDriveCodeChallenge,
  createGoogleDriveCodeVerifier,
  createGoogleDriveOAuthState,
  verifyGoogleDriveOAuthState,
} from "@/lib/integrations/google-drive/oauth-state";

export const GOOGLE_GROWTH_STATE_COOKIE = "google_growth_oauth_state";
export const GOOGLE_GROWTH_VERIFIER_COOKIE = "google_growth_oauth_verifier";
export const GOOGLE_GROWTH_COOKIE_PATH = "/api/integrations/google-growth";

export function createGrowthOAuthState(
  organizationId: string,
  userId: string,
  secret: string
) {
  return createGoogleDriveOAuthState(organizationId, userId, secret, "workspace");
}

export function verifyGrowthOAuthState(nonce: string, cookie: string, secret: string) {
  const binding = verifyGoogleDriveOAuthState(nonce, cookie, secret);
  if (binding?.profile !== "workspace") return null;
  return { organizationId: binding.organizationId, userId: binding.userId };
}

export const createGrowthCodeVerifier = createGoogleDriveCodeVerifier;
export const createGrowthCodeChallenge = createGoogleDriveCodeChallenge;
