import { createHash, randomBytes } from "node:crypto";
import { decode, encode } from "next-auth/jwt";
import {
  GOOGLE_CONSENT_SCOPES,
  type GoogleConsentProfile,
} from "./token-response";

export const GOOGLE_DRIVE_STATE_COOKIE = "google_drive_oauth_state";
export const GOOGLE_DRIVE_VERIFIER_COOKIE = "google_drive_oauth_verifier";
export const GOOGLE_DRIVE_COOKIE_PATH = "/api/integrations/google-drive";
export const GOOGLE_OAUTH_STATE_TTL_SECONDS = 600;

type GoogleOAuthFlow = "workspace" | "growth";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stateNonce = /^[A-Za-z0-9_-]{43}$/;

// Auth.js provides an authenticated encrypted envelope, using a distinct
// derived key for each salt. Neither Google flow accepts a session JWT or the
// other flow's state, even when their organization, user and scopes match.
const purpose = (flow: GoogleOAuthFlow) =>
  `zooka:google-oauth:${flow}:state:v2`;

export async function createGoogleOAuthState(
  flow: GoogleOAuthFlow,
  organizationId: string,
  userId: string,
  secret: string,
  profile: GoogleConsentProfile
) {
  const nonce = randomBytes(32).toString("base64url");
  const audience = purpose(flow);
  const cookie = await encode({
    secret,
    salt: audience,
    maxAge: GOOGLE_OAUTH_STATE_TTL_SECONDS,
    token: { aud: audience, organizationId, userId, nonce, profile },
  });
  return { nonce, cookie };
}

export async function verifyGoogleOAuthState(
  flow: GoogleOAuthFlow,
  nonce: string,
  cookie: string,
  secret: string
) {
  if (!stateNonce.test(nonce) || !cookie || cookie.length > 4096) {
    return null;
  }

  const audience = purpose(flow);
  try {
    const state = await decode({ secret, salt: audience, token: cookie });
    if (!state) {
      return null;
    }
    const { aud, exp, iat, organizationId, userId, profile } = state;
    const now = Math.floor(Date.now() / 1000);
    if (
      aud !== audience ||
      state.nonce !== nonce ||
      typeof organizationId !== "string" ||
      !uuid.test(organizationId) ||
      typeof userId !== "string" ||
      !uuid.test(userId) ||
      typeof profile !== "string" ||
      !Object.hasOwn(GOOGLE_CONSENT_SCOPES, profile) ||
      (flow === "growth" && profile !== "workspace") ||
      typeof iat !== "number" ||
      !Number.isSafeInteger(iat) ||
      iat > now + 15 ||
      typeof exp !== "number" ||
      !Number.isSafeInteger(exp) ||
      exp <= now ||
      exp <= iat ||
      exp - iat > GOOGLE_OAUTH_STATE_TTL_SECONDS
    ) {
      return null;
    }
    return { organizationId, userId, profile: profile as GoogleConsentProfile };
  } catch {
    // Expired, invalid, and legacy unencrypted cookies all fail closed.
    return null;
  }
}

export function createGoogleDriveOAuthState(
  organizationId: string,
  userId: string,
  secret: string,
  profile: GoogleConsentProfile = "workspace"
) {
  return createGoogleOAuthState(
    "workspace",
    organizationId,
    userId,
    secret,
    profile
  );
}

export function verifyGoogleDriveOAuthState(
  nonce: string,
  cookie: string,
  secret: string
) {
  return verifyGoogleOAuthState("workspace", nonce, cookie, secret);
}

export function createGoogleDriveCodeVerifier() {
  return randomBytes(32).toString("base64url");
}

export function createGoogleDriveCodeChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}
