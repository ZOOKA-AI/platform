import { NextResponse } from "next/server";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import {
  getIntegrationTokens,
  saveIntegrationConnection,
} from "@/lib/integrations/catalog";
import {
  isOAuthProviderConfigured,
  isOAuthProviderId,
  OAUTH_PROVIDERS,
} from "@/lib/integrations/oauth/config";
import {
  getOAuthAccessToken,
  saveOAuthConnection,
} from "@/lib/integrations/oauth/store";
import {
  isTokenProviderId,
  TOKEN_PROVIDERS,
} from "@/lib/integrations/token-providers";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { requireWorkspaceRole } from "@/lib/auth/workspace";

/**
 * BYOK connect: the signed-in user pastes their own access token instead of
 * completing an OAuth dance. Two families are supported:
 * - OAuth providers whose app is not configured yet (GitHub, Vercel, X)
 * - token providers whose account is a business/page token (Instagram)
 * Either way the token is validated against the provider, stored as AES-256-GCM
 * ciphertext, and read back once to prove the round trip before we report
 * success.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const isOAuth = isOAuthProviderId(provider);
  const isToken = isTokenProviderId(provider);
  if (!isOAuth && !isToken) {
    return NextResponse.json({ error: "unknown_provider" }, { status: 404 });
  }
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (
    request.headers.get("x-displayed-organization-id") !==
    context.organizationId
  ) {
    return NextResponse.json(
      { error: "workspace_selection_changed" },
      { status: 409 }
    );
  }
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  const entitlements = await getWorkspaceEntitlements(context.organizationId, runDb);
  if (!entitlements.canConnectIntegrations) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }

  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
  } | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (token.length < 20) {
    return NextResponse.json({ error: "invalid_token" }, { status: 400 });
  }

  if (isToken) {
    const definition = TOKEN_PROVIDERS[provider];
    let url: string;
    try {
      url =
        typeof definition.validateUrl === "function"
          ? definition.validateUrl(token)
          : definition.validateUrl;
    } catch {
      return NextResponse.json({ error: "invalid_token" }, { status: 400 });
    }
    let validatedToken = token;
    let account = {
      accountId: null as string | null,
      accountName: null as string | null,
      extra: {} as Record<string, unknown>,
    };
    try {
      const response = await guardedFetch(
        url,
        {
          method: definition.validateMethod ?? "GET",
          headers: {
            Accept: "application/json",
            ...definition.auth(token),
            "User-Agent": "zooka-ai",
            ...(definition.validateMethod === "POST"
              ? {
                  "Content-Type":
                    definition.validateContentType ??
                    "application/x-www-form-urlencoded",
                }
              : {}),
          },
          ...(definition.validateMethod === "POST" && definition.validateBody
            ? { body: definition.validateBody(token) }
            : {}),
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        },
        { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
      );
      if (response.status === 401 || response.status === 403) {
        return NextResponse.json({ error: "token_rejected" }, { status: 400 });
      }
      if (provider === "ryze" && response.status === 400) {
        const rejection = (await response.json().catch(() => null)) as {
          error?: unknown;
        } | null;
        if (
          rejection?.error === "invalid_grant" ||
          rejection?.error === "invalid_token"
        ) {
          return NextResponse.json(
            { error: "token_rejected" },
            { status: 400 }
          );
        }
      }
      if (!response.ok) {
        return NextResponse.json(
          { error: "provider_unreachable" },
          { status: 502 }
        );
      }
      try {
        const payload = definition.decode
          ? definition.decode(await response.text())
          : ((await response.json()) as Record<string, unknown>);
        account = definition.describe(payload);
        validatedToken = definition.tokenToPersist?.(payload, token) ?? token;
      } catch {
        // Slack answers 200 with {ok:false} for a bad token, and several
        // providers embed the error in a 200 body. A credential that cannot be
        // described is rejected, never stored as "connected".
        return NextResponse.json({ error: "token_rejected" }, { status: 400 });
      }
    } catch {
      return NextResponse.json(
        { error: "provider_unreachable" },
        { status: 502 }
      );
    }

    let encryptedRoundTrip: boolean;
    try {
      encryptedRoundTrip = await runDb(async () => {
        await saveIntegrationConnection({
          workspaceId: context.organizationId,
          userId: context.user.id,
          providerId: provider,
          tokens: {
            accessToken: validatedToken,
            tokenType: "bearer",
            ...account.extra,
          },
          scopes: definition.scopes,
          displayName: account.accountName,
          connectedBy: context.user.id,
          expiresAt: null,
        });
        const readBack = await getIntegrationTokens(context.organizationId, provider, context.user.id);
        return readBack?.accessToken === validatedToken;
      });
    } catch (error) {
      // The provider can invalidate the submitted token when it rotates. Never
      // claim a durable connection, or expose storage errors, if retention fails.
      return NextResponse.json({ error: "storage_failed" }, { status: 500 });
    }
    if (!encryptedRoundTrip) {
      return NextResponse.json({ error: "storage_failed" }, { status: 500 });
    }
    return NextResponse.json({
      provider,
      connected: true,
      accountName: account.accountName,
      accountId: account.accountId,
      oauthAvailable: false,
      encryptedRoundTrip,
    });
  }

  const definition = OAUTH_PROVIDERS[provider as keyof typeof OAUTH_PROVIDERS];
  let account = {
    accountId: null as string | null,
    accountName: null as string | null,
    avatarUrl: null as string | null,
  };
  try {
    const response = await guardedFetch(
      definition.userUrl,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "User-Agent": "zooka-ai",
        },
        cache: "no-store",
      },
      { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
    );
    if (response.status === 401 || response.status === 403) {
      return NextResponse.json({ error: "token_rejected" }, { status: 400 });
    }
    if (!response.ok) {
      return NextResponse.json(
        { error: "provider_unreachable" },
        { status: 502 }
      );
    }
    account = definition.describeAccount(
      (await response.json()) as Record<string, unknown>
    );
  } catch {
    return NextResponse.json(
      { error: "provider_unreachable" },
      { status: 502 }
    );
  }

  const encryptedRoundTrip = await runDb(async () => {
    const stored = await saveOAuthConnection({
      organizationId: context.organizationId,
      userId: context.user.id,
      provider: provider as keyof typeof OAUTH_PROVIDERS,
      tokens: { accessToken: token, tokenType: "bearer" },
      accountId: account.accountId,
      accountName: account.accountName,
      avatarUrl: account.avatarUrl,
      scopes: definition.scopes.join(" "),
      tokenExpiresAt: null,
    });
    if (!stored) return false;
    const readBack = await getOAuthAccessToken(
      context.organizationId,
      provider as keyof typeof OAUTH_PROVIDERS,
      context.user.id
    );
    return readBack === token;
  }).catch(() => false);
  if (!encryptedRoundTrip) {
    return NextResponse.json({ error: "storage_failed" }, { status: 500 });
  }
  return NextResponse.json({
    provider,
    connected: true,
    accountName: account.accountName,
    oauthAvailable: isOAuthProviderConfigured(
      provider as keyof typeof OAUTH_PROVIDERS
    ),
    encryptedRoundTrip,
  });
}
