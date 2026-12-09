import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import {
  GOOGLE_CONSENT_SCOPES,
  type GoogleConsentProfile,
} from "./token-response";

export const GOOGLE_DRIVE_STATE_COOKIE = "google_drive_oauth_state";
export const GOOGLE_DRIVE_VERIFIER_COOKIE = "google_drive_oauth_verifier";
export const GOOGLE_DRIVE_COOKIE_PATH = "/api/integrations/google-drive";

// The state cookie is signed with a key derived (HKDF) for this one purpose, so
// the application secret itself never keys an HMAC and a signature made here
// cannot be replayed as any other signature the app produces. This is a MAC over
// organizationId:userId:nonce:profile verified in constant time, not a password hash.
function stateSigningKey(appSecret: string) {
  return Buffer.from(
    hkdfSync(
      "sha256",
      appSecret,
      "zooka-google-drive-oauth-state",
      "state-cookie-v1",
      32
    )
  );
}

function signature(
  organizationId: string,
  userId: string,
  nonce: string,
  profile: GoogleConsentProfile,
  appSecret: string
) {
  // codeql[js/insufficient-password-hash]
  return createHmac("sha256", stateSigningKey(appSecret))
    .update(`${organizationId}:${userId}:${nonce}:${profile}`)
    .digest("base64url");
}

export function createGoogleDriveOAuthState(
  organizationId: string,
  userId: string,
  secret: string,
  profile: GoogleConsentProfile = "workspace"
) {
  const nonce = randomBytes(32).toString("base64url");
  return {
    nonce,
    cookie: `${organizationId}.${userId}.${nonce}.${profile}.${signature(
      organizationId,
      userId,
      nonce,
      profile,
      secret
    )}`,
  };
}

export function verifyGoogleDriveOAuthState(
  nonce: string,
  cookie: string,
  secret: string
) {
  const [
    organizationId,
    userId,
    cookieNonce,
    profile,
    cookieSignature,
    ...extra
  ] = cookie.split(".");
  if (
    extra.length > 0 ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      organizationId ?? ""
    ) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      userId ?? ""
    ) ||
    !cookieNonce ||
    !profile ||
    !Object.hasOwn(GOOGLE_CONSENT_SCOPES, profile) ||
    !cookieSignature ||
    cookieNonce !== nonce
  ) {
    return null;
  }
  const expected = Buffer.from(
    signature(
      organizationId,
      userId,
      cookieNonce,
      profile as GoogleConsentProfile,
      secret
    ),
    "base64url"
  );
  const actual = Buffer.from(cookieSignature, "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  return { organizationId, userId, profile: profile as GoogleConsentProfile };
}

export function createGoogleDriveCodeVerifier() {
  return randomBytes(32).toString("base64url");
}

export function createGoogleDriveCodeChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}
