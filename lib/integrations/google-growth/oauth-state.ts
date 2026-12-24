/**
 * CSRF state + PKCE for the growth connector.
 *
 * Growth uses the shared state envelope with its own derived key and PKCE helpers.
 * Its callback binds the organization and user; Growth requests a fixed set
 * of scopes and has no selectable Workspace product.
 */
import {
  createGoogleDriveCodeChallenge,
  createGoogleDriveCodeVerifier,
  createGoogleOAuthState,
  verifyGoogleOAuthState,
} from "@/lib/integrations/google-drive/oauth-state";

export { GOOGLE_OAUTH_STATE_TTL_SECONDS } from "@/lib/integrations/google-drive/oauth-state";

export const GOOGLE_GROWTH_STATE_COOKIE = "google_growth_oauth_state";
export const GOOGLE_GROWTH_VERIFIER_COOKIE = "google_growth_oauth_verifier";
export const GOOGLE_GROWTH_COOKIE_PATH = "/api/integrations/google-growth";

export function createGrowthOAuthState(
  organizationId: string,
  userId: string,
  secret: string
) {
  return createGoogleOAuthState(
    "growth",
    organizationId,
    userId,
    secret,
    "workspace"
  );
}

export async function verifyGrowthOAuthState(
  nonce: string,
  cookie: string,
  secret: string
) {
  const binding = await verifyGoogleOAuthState("growth", nonce, cookie, secret);
  if (binding?.profile !== "workspace") {
    return null;
  }
  return { organizationId: binding.organizationId, userId: binding.userId };
}

export const createGrowthCodeVerifier = createGoogleDriveCodeVerifier;
export const createGrowthCodeChallenge = createGoogleDriveCodeChallenge;
