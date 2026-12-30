import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { isAppConnectProviderId } from "@/lib/integrations/oauth/app-connect";
import { finishAppConnect } from "@/lib/integrations/oauth/app-connect-routes";
import {
  getOAuthClientConfig,
  getOAuthStateSecret,
  isOAuthProviderId,
  OAUTH_PROVIDERS,
} from "@/lib/integrations/oauth/config";
import { applyReturnTo } from "@/lib/integrations/oauth/return-to";
import {
  oauthCookiePath,
  oauthStateCookieName,
  readOAuthState,
} from "@/lib/integrations/oauth/state";
import { saveOAuthConnection } from "@/lib/integrations/oauth/store";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { requireWorkspaceRole } from "@/lib/auth/workspace";

// The app-connect callback stores a credential, so it runs in the signed-in
// admin's tenant transaction like every other write.
const finishAppConnectInTenant = withRequestTenantHandler(
  (request: Request, context: { provider: string }) =>
    finishAppConnect(
      request,
      context.provider as Parameters<typeof finishAppConnect>[1]
    )
);

interface TokenPayload {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

function bounce(origin: string, provider: string, outcome: string) {
  return NextResponse.redirect(
    new URL(`/settings/integrations?${provider}=${outcome}`, origin)
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  if (isAppConnectProviderId(provider)) {
    return finishAppConnect(request, provider);
  }
  // Back to the chat that asked for this connection, when one did.
  const back = (response: NextResponse, succeeded: boolean) =>
    applyReturnTo(response, request, provider, succeeded);
  const requestUrl = new URL(request.url);
  const origin = requestUrl.origin;
  if (!isOAuthProviderId(provider)) {
    return back(bounce(origin, "oauth", "error"), false);
  }

  const secret = getOAuthStateSecret();
  const config = getOAuthClientConfig(provider, origin);
  if (!secret || !config) {
    return back(bounce(origin, provider, "unavailable"), false);
  }

  const code = requestUrl.searchParams.get("code");
  const state = requestUrl.searchParams.get("state");
  const denied = requestUrl.searchParams.get("error");
  if (denied || !code) {
    return back(bounce(origin, provider, "error"), false);
  }

  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(oauthStateCookieName(provider))?.value;
  const verified = readOAuthState(provider, cookieValue, state, secret);
  if (!verified) {
    return back(bounce(origin, provider, "error"), false);
  }

  const context = await requireWorkspaceRole("member");
  if (
    !context || context.user.type !== "regular" ||
    context.organizationId !== verified.organizationId ||
    context.user.id !== verified.userId
  ) {
    return back(bounce(origin, provider, "error"), false);
  }
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });

  const definition = OAUTH_PROVIDERS[provider];
  // A JSON body is right for GitHub, Vercel and X. Meta and LinkedIn are plain
  // OAuth 2.0 servers: they want an urlencoded body and an explicit grant type,
  // and answer 400 to anything else.
  const tokenRequest =
    definition.tokenBody === "form"
      ? {
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            code,
            redirect_uri: config.redirectUri,
            grant_type: "authorization_code",
          }).toString(),
        }
      : {
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            code,
            redirect_uri: config.redirectUri,
          }),
        };

  let tokens: TokenPayload;
  try {
    const tokenResponse = await fetch(definition.tokenUrl, {
      method: "POST",
      headers: tokenRequest.headers,
      body: tokenRequest.body,
      cache: "no-store",
    });
    tokens = (await tokenResponse.json()) as TokenPayload;
  } catch {
    return back(bounce(origin, provider, "error"), false);
  }
  if (!tokens.access_token || tokens.error) {
    return back(bounce(origin, provider, "token_failed"), false);
  }
  const accessToken = tokens.access_token;

  let account: {
    accountId: string | null;
    accountName: string | null;
    avatarUrl: string | null;
  } = { accountId: null, accountName: null, avatarUrl: null };
  try {
    const userResponse = await fetch(definition.userUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (userResponse.ok) {
      account = definition.describeAccount(
        (await userResponse.json()) as Record<string, unknown>
      );
    }
  } catch {
    // A profile lookup failure must not discard a valid token grant.
  }

  const stored = await runDb(() => saveOAuthConnection({
    organizationId: context.organizationId,
    userId: context.user.id,
    provider,
    tokens: {
      accessToken,
      refreshToken: tokens.refresh_token,
      tokenType: tokens.token_type,
      scope: tokens.scope ?? definition.scopes.join(" "),
    },
    accountId: account.accountId,
    accountName: account.accountName,
    avatarUrl: account.avatarUrl,
    scopes: tokens.scope ?? definition.scopes.join(" "),
    tokenExpiresAt:
      typeof tokens.expires_in === "number"
        ? new Date(Date.now() + tokens.expires_in * 1000)
        : null,
  })).catch(() => false);
  if (!stored) {
    return back(bounce(origin, provider, "storage_failed"), false);
  }

  const response = bounce(origin, provider, "success");
  response.cookies.set(oauthStateCookieName(provider), "", {
    httpOnly: true,
    maxAge: 0,
    path: oauthCookiePath(provider),
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return back(response, true);
}
