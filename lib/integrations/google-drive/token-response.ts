import { z } from "zod";
import type { GoogleConsentProfile } from "./consent-profile";

export { requestedGoogleConsent } from "./consent-profile";
export type { GoogleConsentProfile } from "./consent-profile";

export const GOOGLE_DRIVE_SCOPE =
  "https://www.googleapis.com/auth/drive.readonly";

export const GOOGLE_GMAIL_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";

/** Send-only Gmail scope: lets the workspace agent compose mail as the user. */
export const GOOGLE_GMAIL_SEND_SCOPE =
  "https://www.googleapis.com/auth/gmail.send";

/**
 * Calendar events only, not the whole calendar list: enough for the agent to
 * read the day and create an appointment without touching sharing settings.
 */
export const GOOGLE_CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";

/** Scopes the workspace Google connection may request. */
export const GOOGLE_READ_SCOPES = [
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  GOOGLE_CALENDAR_SCOPE,
];

export const GOOGLE_CONSENT_SCOPES = {
  workspace: GOOGLE_READ_SCOPES,
  "workspace-read": [GOOGLE_DRIVE_SCOPE, GOOGLE_GMAIL_SCOPE],
};

export type GoogleConsentProfile = keyof typeof GOOGLE_CONSENT_SCOPES;

export function requestedGoogleConsent(
  params: URLSearchParams
): GoogleConsentProfile | null {
  const access = params.getAll("access");
  if (access.length > 1 || params.has("product")) {
    return null;
  }
  if (access[0] === "read") {
    return "workspace-read";
  }
  return !access.length || access[0] === "full" ? "workspace" : null;
}

export function grantedGoogleScopes(
  reported: string | undefined,
  allowed: readonly string[]
) {
  const scopes = [...new Set((reported ?? "").split(/\s+/).filter(Boolean))];
  if (
    !scopes.length ||
    scopes.some(
      (scope) => !GOOGLE_READ_SCOPES.includes(scope) || !allowed.includes(scope)
    )
  ) {
    throw new Error("Google did not return a permitted grant");
  }
  return scopes.join(" ");
}

const tokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number().finite(),
  scope: z.string().min(1),
});

export type GoogleDriveTokens = z.infer<typeof tokensSchema>;

export function isRevokedGoogleDriveGrant(errorCode: unknown) {
  return errorCode === "invalid_grant";
}

export function parseGoogleDriveTokens(
  value: unknown,
  previousRefreshToken?: string,
  requestedScopes: readonly string[] = GOOGLE_READ_SCOPES
) {
  const parsed = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      expires_in: z.number().positive(),
      scope: z.string().optional(),
      token_type: z.string().optional(),
    })
    .parse(value);
  const scope = grantedGoogleScopes(parsed.scope, requestedScopes);
  if (
    !scope.split(" ").includes(GOOGLE_DRIVE_SCOPE) ||
    (parsed.token_type && parsed.token_type.toLowerCase() !== "bearer")
  ) {
    throw new Error("Google read-only access was not granted");
  }
  const refreshToken = parsed.refresh_token ?? previousRefreshToken;
  if (!refreshToken) {
    throw new Error("Google did not return a refresh token");
  }
  return tokensSchema.parse({
    accessToken: parsed.access_token,
    refreshToken,
    expiresAt: Date.now() + parsed.expires_in * 1000,
    scope,
  });
}

/** Granted scopes are authorization evidence, not a live provider health check. */
export function googleProvidersForScopes(scope: string): string[] {
  const scopes = new Set(scope.split(/\s+/).filter(Boolean));
  const providers: string[] = [];
  if (scopes.has(GOOGLE_DRIVE_SCOPE)) {
    providers.push("google_drive");
  }
  if (scopes.has(GOOGLE_GMAIL_SCOPE)) {
    providers.push("gmail");
  }
  if (scopes.has(GOOGLE_CALENDAR_SCOPE)) {
    providers.push("google_calendar");
  }
  return providers;
}
