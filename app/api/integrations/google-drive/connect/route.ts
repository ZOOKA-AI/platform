import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { assertCanConnect } from "@/lib/billing/assert-entitlement";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import {
  createGoogleDriveCodeChallenge,
  createGoogleDriveCodeVerifier,
  createGoogleDriveOAuthState,
  GOOGLE_DRIVE_COOKIE_PATH,
  GOOGLE_DRIVE_STATE_COOKIE,
  GOOGLE_DRIVE_VERIFIER_COOKIE,
  GOOGLE_OAUTH_STATE_TTL_SECONDS,
} from "@/lib/integrations/google-drive/oauth-state";
import { getGoogleDriveOAuthConfig } from "@/lib/integrations/google-drive/server";
import {
  GOOGLE_CONSENT_SCOPES,
  requestedGoogleConsent,
} from "@/lib/integrations/google-drive/token-response";
import { rememberReturnTo } from "@/lib/integrations/oauth/return-to";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

async function GETImpl(request: Request) {
  const context = await requireWorkspaceRole("admin");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Workspace admin access required." },
      {
        status: 403,
      }
    );
  }

  const entitlements = await getWorkspaceEntitlements(context.organizationId);
  /*
   * The billing status and the plan contract must agree before a connector is
   * opened; assertCanConnect is the same rule the marketing page promises.
   */
  let allowedToConnect = entitlements.canConnectIntegrations;
  try {
    assertCanConnect(entitlements.plan, "drive");
  } catch {
    allowedToConnect = false;
  }
  if (!allowedToConnect) {
    return NextResponse.redirect(
      new URL("/settings/integrations?googleDrive=upgrade", request.url)
    );
  }

  const config = getGoogleDriveOAuthConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Google Drive OAuth is not configured." },
      { status: 503 }
    );
  }

  const profile = requestedGoogleConsent(new URL(request.url).searchParams);
  if (!profile) {
    return NextResponse.json(
      { error: "Unsupported Google permission selection." },
      { status: 400 }
    );
  }
  const { nonce, cookie } = await createGoogleDriveOAuthState(
    context.organizationId,
    context.user.id,
    config.authSecret,
    profile
  );
  const verifier = createGoogleDriveCodeVerifier();
  const authorizationUrl = new URL(
    "https://accounts.google.com/o/oauth2/v2/auth"
  );
  authorizationUrl.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: GOOGLE_CONSENT_SCOPES[profile].join(" "),
    include_granted_scopes: "false",
    access_type: "offline",
    prompt: "consent",
    state: nonce,
    code_challenge: createGoogleDriveCodeChallenge(verifier),
    code_challenge_method: "S256",
  }).toString();

  const response = NextResponse.redirect(authorizationUrl);
  const cookieOptions = {
    httpOnly: true,
    maxAge: GOOGLE_OAUTH_STATE_TTL_SECONDS,
    path: GOOGLE_DRIVE_COOKIE_PATH,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
  };
  response.cookies.set(GOOGLE_DRIVE_STATE_COOKIE, cookie, cookieOptions);
  response.cookies.set(GOOGLE_DRIVE_VERIFIER_COOKIE, verifier, cookieOptions);
  return rememberReturnTo(response, request);
}

// Tenant-scoped exports: every query runs inside the caller's tenant
// transaction, so row level security is evaluated for this workspace.
export const GET = withRequestTenantHandler(GETImpl);
