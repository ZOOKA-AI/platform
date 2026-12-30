import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import {
  createOAuthState,
  oauthStateCookieName,
} from "@/lib/integrations/oauth/state";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { rememberReturnTo } from "@/lib/integrations/oauth/return-to";

const CALLBACK_URI = "https://zooka-ai.com/api/integrations/x/callback";
const SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access"];

export async function GET(request: Request) {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Sign in to connect your own account." },
      { status: 403 }
    );
  }
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  const entitlements = await getWorkspaceEntitlements(context.organizationId, runDb);
  if (!entitlements.canConnectIntegrations) {
    return NextResponse.redirect(
      new URL("/settings/integrations?x=upgrade", request.url)
    );
  }

  const clientId = process.env.X_CLIENT_ID;
  const secret = process.env.AUTH_SECRET;
  if (!clientId || !process.env.X_CLIENT_SECRET || !secret) {
    return NextResponse.json({ error: "x_not_configured" }, { status: 503 });
  }

  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  const { nonce, cookie } = createOAuthState(
    "x",
    context.organizationId,
    context.user.id,
    secret,
    { codeVerifier }
  );
  const authorizeUrl = new URL("https://x.com/i/oauth2/authorize");
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK_URI,
    scope: SCOPES.join(" "),
    state: nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  }).toString();

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(oauthStateCookieName("x"), cookie, {
    httpOnly: true,
    maxAge: 600,
    path: "/api/integrations/x",
    sameSite: "lax",
    secure: true,
  });
  return rememberReturnTo(response, request);
}
