import "server-only";

import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { saveIntegrationConnection } from "@/lib/integrations/catalog";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { lovableTokenMetadata } from "@/lib/integrations/lovable/token-refresh";
import { notionOAuthMetadata } from "@/lib/integrations/notion/token-refresh";
import {
  APP_CONNECT,
  type AppConnectProviderId,
  appConnectStateKey,
  createPkceVerifier,
  getAppConnectClient,
  normalizeShopDomain,
  oauthTokenMetadata,
  pkceChallengeFor,
  verifyShopifyHmac,
} from "@/lib/integrations/oauth/app-connect";
import { getOAuthStateSecret } from "@/lib/integrations/oauth/config";
import {
  applyReturnTo,
  rememberReturnTo,
} from "@/lib/integrations/oauth/return-to";
import {
  createOAuthState,
  oauthCookiePath,
  oauthStateCookieName,
  readOAuthState,
} from "@/lib/integrations/oauth/state";
import { TOKEN_PROVIDERS } from "@/lib/integrations/token-providers";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { guardedFetch } from "@/lib/studio/outbound-guard";

function settings(origin: string, provider: string, outcome: string) {
  return NextResponse.redirect(
    new URL(`/settings/integrations?${provider}=${outcome}#${provider}`, origin)
  );
}

function clearState(response: NextResponse, provider: string) {
  response.cookies.set(oauthStateCookieName(provider), "", {
    httpOnly: true,
    maxAge: 0,
    path: oauthCookiePath(provider),
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}

/** Step 1: the Connect button. Sends the admin to the provider's consent screen. */
export async function startAppConnect(
  request: Request,
  provider: AppConnectProviderId
) {
  const origin = new URL(request.url).origin;
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Workspace admin access required." },
      { status: 403 }
    );
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const entitlements = await getWorkspaceEntitlements(
    context.organizationId,
    runDb
  );
  if (!entitlements.canConnectIntegrations) {
    return settings(origin, provider, "upgrade");
  }

  const definition = APP_CONNECT[provider];
  const client = getAppConnectClient(provider, origin);
  const secret = getOAuthStateSecret();
  if (!client || !secret) {
    // The card falls back to the pasted token; nothing that worked is lost.
    return settings(origin, provider, "unavailable");
  }

  let shop: string | null = null;
  if (definition.needsShop) {
    shop = normalizeShopDomain(new URL(request.url).searchParams.get("shop"));
    if (!shop) {
      return settings(origin, provider, "shop_required");
    }
  }

  // The PKCE verifier rides inside the signed, httpOnly state cookie; only its hash leaves.
  const codeVerifier = definition.pkce ? createPkceVerifier() : undefined;
  const { nonce, cookie } = createOAuthState(
    appConnectStateKey(provider, shop),
    context.organizationId,
    context.user.id,
    secret,
    codeVerifier ? { codeVerifier } : {}
  );
  const response = NextResponse.redirect(
    definition.authorizeUrl({
      client,
      state: nonce,
      shop,
      codeChallenge: codeVerifier ? pkceChallengeFor(codeVerifier) : undefined,
    })
  );
  response.cookies.set(oauthStateCookieName(provider), cookie, {
    httpOnly: true,
    maxAge: 600,
    path: oauthCookiePath(provider),
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return rememberReturnTo(response, request);
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return undefined;
}

/**
 * Step 2: the provider sends the user back. Every check runs before anything
 * is stored: signed state bound to this workspace, user and store; Shopify's
 * own HMAC; the same signed-in user; a real token; and a live call proving the
 * token reads the account. Only then is it saved, encrypted, in the same shape
 * as a pasted token.
 */
export async function finishAppConnect(
  request: Request,
  provider: AppConnectProviderId
) {
  const url = new URL(request.url);
  const origin = url.origin;
  const fail = (outcome: string) =>
    applyReturnTo(
      clearState(settings(origin, provider, outcome), provider),
      request,
      provider,
      false
    );

  const definition = APP_CONNECT[provider];
  const client = getAppConnectClient(provider, origin);
  const secret = getOAuthStateSecret();
  if (!client || !secret) {
    return fail("unavailable");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (url.searchParams.get("error") || !code || !state) {
    return fail("error");
  }

  let shop: string | null = null;
  if (definition.needsShop) {
    const raw = url.searchParams.get("shop");
    shop = normalizeShopDomain(raw);
    if (!shop || shop !== raw) {
      return fail("error");
    }
    if (!verifyShopifyHmac(url.searchParams, client.clientSecret)) {
      return fail("error");
    }
  }

  const verified = readOAuthState(
    appConnectStateKey(provider, shop),
    readCookie(request, oauthStateCookieName(provider)),
    state,
    secret
  );
  if (!verified) {
    return fail("error");
  }
  if (definition.pkce && !verified.codeVerifier) {
    return fail("error");
  }

  // The user who started the flow must be the one finishing it, in the same workspace.
  const context = await requireWorkspaceRole("member");
  if (
    !context ||
    context.user.type !== "regular" ||
    context.organizationId !== verified.organizationId ||
    context.user.id !== verified.userId
  ) {
    return fail("error");
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });

  let credential: string | null = null;
  let tokenMetadata:
    | {
        refreshToken?: string;
        expiresAt: string | null;
        oauthRedirectUri?: string;
      }
    | undefined;
  try {
    const exchange = definition.tokenRequest({
      client,
      code,
      shop,
      codeVerifier: verified.codeVerifier,
    });
    const response = await guardedFetch(exchange.url, {
      ...exchange.init,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    credential = response.ok ? definition.credentialFrom(payload, shop) : null;
    if (credential && provider === "notion") {
      tokenMetadata = notionOAuthMetadata(payload);
    }
    if (credential && provider === "lovable") {
      tokenMetadata = lovableTokenMetadata(payload);
    }
    if (credential && definition.refreshRequest) {
      tokenMetadata = {
        ...oauthTokenMetadata(payload),
        oauthRedirectUri: client.redirectUri,
      };
    }
  } catch {
    return fail("error");
  }
  if (!credential) {
    return fail("token_failed");
  }

  // Prove the token works before calling it connected (readiness is computed, not declared).
  const tokenProvider = TOKEN_PROVIDERS[provider];
  let account: ReturnType<typeof tokenProvider.describe>;
  try {
    const validateUrl =
      typeof tokenProvider.validateUrl === "function"
        ? tokenProvider.validateUrl(credential)
        : tokenProvider.validateUrl;
    const isPost = tokenProvider.validateMethod === "POST";
    const response = await guardedFetch(validateUrl, {
      method: tokenProvider.validateMethod ?? "GET",
      headers: {
        ...tokenProvider.auth(credential),
        Accept: "application/json",
        "User-Agent": "zooka-ai",
        ...(isPost
          ? {
              "Content-Type":
                tokenProvider.validateContentType ??
                "application/x-www-form-urlencoded",
            }
          : {}),
      },
      ...(isPost && tokenProvider.validateBody
        ? { body: tokenProvider.validateBody(credential) }
        : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return fail("token_failed");
    }
    account = tokenProvider.describe(
      (await response.json()) as Record<string, unknown>
    );
  } catch {
    return fail("token_failed");
  }

  try {
    await runDb(() =>
      saveIntegrationConnection({
        workspaceId: context.organizationId,
        userId: context.user.id,
        providerId: provider,
        tokens: {
          accessToken: credential,
          tokenType: "bearer",
          connectedVia: "oauth",
          ...account.extra,
          ...tokenMetadata,
        },
        scopes: definition.scopes,
        displayName: account.accountName,
        connectedBy: verified.userId,
        expiresAt: tokenMetadata?.expiresAt
          ? new Date(tokenMetadata.expiresAt)
          : null,
      })
    );
  } catch {
    return fail("storage_failed");
  }

  return applyReturnTo(
    clearState(settings(origin, provider, "success"), provider),
    request,
    provider,
    true
  );
}
