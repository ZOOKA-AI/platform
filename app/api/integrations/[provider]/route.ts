import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { oauthConnection } from "@/lib/db/schema";
import { runWithCommanderDb } from "@/lib/db/tenant-context";
import {
  disconnectIntegration,
  hasIntegrationAccessToken,
  listWorkspaceIntegrations,
} from "@/lib/integrations/catalog";
import {
  APP_CONNECT,
  isAppConnectConfigured,
  isAppConnectProviderId,
} from "@/lib/integrations/oauth/app-connect";
import {
  isOAuthProviderConfigured,
  isOAuthProviderId,
} from "@/lib/integrations/oauth/config";
import {
  deleteOAuthConnection,
  getOAuthConnection,
} from "@/lib/integrations/oauth/store";
import { isTokenProviderId } from "@/lib/integrations/token-providers";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

async function tokenProviderState(workspaceId: string, provider: string) {
  const connections = await listWorkspaceIntegrations(workspaceId);
  const row = connections.find((item) => item.providerId === provider);
  return {
    connected: row?.status === "connected",
    accountName: row?.displayName ?? null,
    connectedAt: row?.lastUsedAt ?? null,
    lastError: row?.lastError ?? null,
  };
}

async function GETImpl(
  _request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const isOAuth = isOAuthProviderId(provider);
  const isToken = isTokenProviderId(provider);
  if (!isOAuth && !isToken) {
    return NextResponse.json({ error: "unknown_provider" }, { status: 404 });
  }
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Match the connection used by the provider probe when both stores have a grant.
  const connection = isOAuth
    ? await getOAuthConnection(context.organizationId, provider)
    : null;
  // Vercel can have a workspace key predating its OAuth integration. The
  // provider probe and the directory use that key only without an OAuth grant.
  const vercelKey = provider === "vercel" && !connection;
  const tokenState =
    (isToken || vercelKey) && !connection
      ? await tokenProviderState(context.organizationId, provider)
      : null;
  const workspaceConnected =
    tokenState?.connected === true &&
    (!vercelKey ||
      (await hasIntegrationAccessToken(context.organizationId, provider).catch(
        () => false
      )));
  return NextResponse.json({
    provider,
    configured: !isOAuth || isOAuthProviderConfigured(provider),
    connected: connection !== null || workspaceConnected,
    ...(vercelKey && workspaceConnected
      ? { credentialSource: "workspace" }
      : {}),
    accountName: connection?.accountName ?? tokenState?.accountName ?? null,
    avatarUrl: connection?.avatarUrl ?? null,
    connectedAt: connection?.connectedAt ?? tokenState?.connectedAt ?? null,
    ...(isToken
      ? {
          lastError: tokenState?.lastError ?? null,
          oneClick:
            isAppConnectProviderId(provider) && isAppConnectConfigured(provider)
              ? { needsShop: APP_CONNECT[provider].needsShop }
              : null,
        }
      : {}),
  });
}

async function DELETEImpl(
  request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const isOAuth = isOAuthProviderId(provider);
  const isToken = isTokenProviderId(provider);
  if (!isOAuth && !isToken) {
    return NextResponse.json({ error: "unknown_provider" }, { status: 404 });
  }
  const context = await getWorkspaceContext();
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!["owner", "admin"].includes(context.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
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
  // An explicit disconnect of the displayed workspace key must never delete
  // an OAuth grant that was saved in another tab in the meantime.
  if (
    provider === "vercel" &&
    new URL(request.url).searchParams.get("credential") === "workspace"
  ) {
    const key = await tokenProviderState(context.organizationId, provider);
    if (
      !key.connected ||
      (await getOAuthConnection(context.organizationId, provider))
    ) {
      return NextResponse.json(
        { error: "connection_changed" },
        { status: 409 }
      );
    }
    await disconnectIntegration(
      context.organizationId,
      provider,
      context.user.id
    );
  } else if (isOAuth && isToken) {
    try {
      await db.transaction((transaction) =>
        runWithCommanderDb(transaction, async () => {
          await deleteOAuthConnection(context.organizationId, provider);
          await disconnectIntegration(
            context.organizationId,
            provider,
            context.user.id
          );
          // The legacy delete helper tolerates missing storage. Require a strict
          // tenant-scoped read before reporting a disconnected dual-mode provider.
          const remaining = await transaction
            .select({ provider: oauthConnection.provider })
            .from(oauthConnection)
            .where(
              and(
                eq(oauthConnection.organizationId, context.organizationId),
                eq(oauthConnection.provider, provider)
              )
            )
            .limit(1);
          const current = await listWorkspaceIntegrations(
            context.organizationId
          );
          if (
            remaining.length > 0 ||
            current.some((item) => item.providerId === provider)
          ) {
            throw new Error("integration_connection_remains");
          }
        })
      );
    } catch {
      return NextResponse.json({ error: "disconnect_failed" }, { status: 503 });
    }
  } else if (isToken) {
    await disconnectIntegration(
      context.organizationId,
      provider,
      context.user.id
    );
  } else if (isOAuth) {
    await deleteOAuthConnection(context.organizationId, provider);
  }
  return NextResponse.json({ provider, connected: false });
}

async function POSTImpl(
  _request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  if (!isOAuthProviderId(provider)) {
    return NextResponse.json({ error: "unknown_provider" }, { status: 404 });
  }
  const context = await getWorkspaceContext();
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const entitlements = await getWorkspaceEntitlements(context.organizationId);
  if (!entitlements.canConnectIntegrations) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }
  if (!isOAuthProviderConfigured(provider)) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  return NextResponse.json({ provider, ready: true });
}

// Tenant-scoped exports: every query runs inside the caller's tenant
// transaction, so row level security is evaluated for this workspace.
export const GET = withRequestTenantHandler(GETImpl);
export const POST = withRequestTenantHandler(POSTImpl);
export const DELETE = withRequestTenantHandler(DELETEImpl);
