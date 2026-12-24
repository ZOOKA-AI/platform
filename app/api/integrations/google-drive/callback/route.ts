import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { reportReadOnlyWrite } from "@/lib/db/write-incident";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import {
  GOOGLE_DRIVE_COOKIE_PATH,
  GOOGLE_DRIVE_STATE_COOKIE,
  GOOGLE_DRIVE_VERIFIER_COOKIE,
  verifyGoogleDriveOAuthState,
} from "@/lib/integrations/google-drive/oauth-state";
import {
  getGoogleDriveOAuthConfig,
  saveGoogleDriveTokens,
} from "@/lib/integrations/google-drive/server";
import {
  GOOGLE_CONSENT_SCOPES,
  parseGoogleDriveTokens,
} from "@/lib/integrations/google-drive/token-response";
import { applyReturnTo } from "@/lib/integrations/oauth/return-to";
import { integrationDbPhases } from "@/lib/integrations/db-phase";

function finish(result: string, stage?: string) {
  const config = getGoogleDriveOAuthConfig();
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL ??
    (config ? new URL(config.redirectUri).origin : "http://localhost:3000");
  const response = NextResponse.redirect(
    new URL(
      `/settings/integrations?googleDrive=${result}${stage ? `&stage=${stage}` : ""}`,
      appUrl
    )
  );
  const cookieOptions = {
    httpOnly: true,
    maxAge: 0,
    path: GOOGLE_DRIVE_COOKIE_PATH,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
  };
  response.cookies.set(GOOGLE_DRIVE_STATE_COOKIE, "", cookieOptions);
  response.cookies.set(GOOGLE_DRIVE_VERIFIER_COOKIE, "", cookieOptions);
  return response;
}

export async function GET(request: Request) {
  // Back to the chat that asked for this connection, when one did.
  const done = (result: string, stage?: string) =>
    applyReturnTo(
      finish(result, stage),
      request,
      "google_drive",
      result === "connected"
    );
  const requestUrl = new URL(request.url);
  const context = await requireWorkspaceRole("member");
  const config = getGoogleDriveOAuthConfig();
  const state = requestUrl.searchParams.get("state");
  const code = requestUrl.searchParams.get("code");
  const cookies = request.headers.get("cookie")?.split("; ") ?? [];
  const stateCookie = cookies
    .find((cookie) => cookie.startsWith(`${GOOGLE_DRIVE_STATE_COOKIE}=`))
    ?.slice(GOOGLE_DRIVE_STATE_COOKIE.length + 1);
  const verifier = cookies
    .find((cookie) => cookie.startsWith(`${GOOGLE_DRIVE_VERIFIER_COOKIE}=`))
    ?.slice(GOOGLE_DRIVE_VERIFIER_COOKIE.length + 1);

  if (!context || context.user.type !== "regular" || !config) {
    return done("unavailable");
  }
  if (requestUrl.searchParams.has("error")) {
    return done("cancelled");
  }
  if (
    requestUrl.searchParams.getAll("state").length > 1 ||
    requestUrl.searchParams.getAll("code").length > 1
  ) {
    return done("error", "state_binding");
  }
  if (!state || !code || !stateCookie || !verifier) {
    return done(
      "error",
      state
        ? code
          ? stateCookie
            ? "no_verifier"
            : "no_state_cookie"
          : "no_code"
        : "no_state"
    );
  }

  let stateBinding: Awaited<ReturnType<typeof verifyGoogleDriveOAuthState>>;
  try {
    stateBinding = await verifyGoogleDriveOAuthState(
      state,
      decodeURIComponent(stateCookie),
      config.authSecret
    );
  } catch {
    return done("error", "state_verify");
  }
  if (
    !stateBinding ||
    stateBinding.organizationId !== context.organizationId ||
    stateBinding.userId !== context.user.id
  ) {
    return done("error", "state_binding");
  }
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });

  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        code_verifier: decodeURIComponent(verifier),
        grant_type: "authorization_code",
        redirect_uri: config.redirectUri,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      console.error("Google token exchange rejected", {
        status: response.status,
      });
      return done("error", `token_${response.status}`);
    }
    const value = await response.json();
    const tokens = parseGoogleDriveTokens(
      value,
      undefined,
      GOOGLE_CONSENT_SCOPES[stateBinding.profile]
    );
    try {
      // The exchange must finish before a tenant transaction starts. Use the
      // authenticated workspace already checked against the signed state.
      const runDb = integrationDbPhases({
        organizationId: context.organizationId,
        userId: context.user.id,
      });
      await runDb(() => saveGoogleDriveTokens(context.organizationId, tokens));
    } catch (error) {
      if (await reportReadOnlyWrite(error, "google_drive")) {
        return done("retry");
      }
      console.error("Google Drive token storage failed", {
        reason: error instanceof Error ? error.name : "unknown",
      });
      return done("error", "save");
    }
    const granted = googleProvidersForScopes(tokens.scope);
    // Gmail send-only has no read badge. The return screen still verifies the
    // requested product before a pending chat can resume.
    const result = done("connected", undefined, granted[0] ?? "gmail");
    const target = new URL(result.headers.get("location")!);
    if (target.searchParams.has("connected")) {
      target.searchParams.set("googleProducts", granted.join(","));
      result.headers.set("location", target.toString());
    }
    return result;
  } catch (error) {
    console.error("Google Drive OAuth callback failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return done("error", "exception");
  }
}
