export const ORPHANS_BRIDGE_ISSUER = "zekr-base44";
export const ORPHANS_BASE44_APP_ID = "692235dc089d5988e8a95db7";
export const ORPHANS_ACCOUNT_ISSUER = `${ORPHANS_BRIDGE_ISSUER}:${ORPHANS_BASE44_APP_ID}`;

// Shared wire format only. Authentication also requires the HMAC, claims and body hash.
export function parseBridgeBearer(authorization: string | null) {
  if (!authorization || authorization.length > 3200) {
    return null;
  }
  return /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(
    authorization
  );
}
