import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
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

async function tokenProviderState(
  workspaceId: string,
  provider: string,
  userId: string
) {
  const connections = await listWorkspaceIntegrations(workspaceId, userId);
  const row = connections.find((item) => item.providerId === provider);
  return {
    connected: row?.status === "connected",
    accountName: row?.displayName ?? null,
    connectedAt: row?.lastUsedAt ?? null,
    lastError: row?.lastError ?? null,
  };
}

export async function GET(
  _request: Request,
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
  const userId = context.user.id;
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId,
  });
  const { connection, tokenState, workspaceConnected, vercelKey } =
    await runDb(async () => {
      // Match the connection used by the provider probe when both stores have a grant.
      const connection = isOAuth
        ? await getOAuthConnection(context.organizationId, provider, userId)
        : null;
      // Vercel can have a workspace key predating its OAuth integration. The
      // provider probe and the directory use that key only without an OAuth grant.
      const vercelKey = provider === "vercel" && !connection;
      const tokenState =
        (isToken || vercelKey) && !connection
          ? await tokenProviderState(
              context.organizationId,
              provider,
              userId
            )
          : null;
      const workspaceConnected =
        tokenState?.connected === true &&
        (!vercelKey ||
          (await hasIntegrationAccessToken(
            context.organizationId,
            provider,
            userId
          ).catch(() => false)));
      return { connection, tokenState, workspaceConnected, vercelKey };
    });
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
  }, { headers: { "cache-control": "no-store" } });
}

export async function DELETE(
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
  if (request.headers.get("x-displayed-organization-id") !== context.organizationId) {
    return NextResponse.json({ error: "workspace_selection_changed" }, { status: 409 });
  }
  const userId = context.user.id;
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId,
  });
  let connectionChanged = false;
  try {
    await runDb(async () => {
      // An explicit disconnect of the displayed workspace key must never delete
      // an OAuth grant that was saved in another tab in the meantime.
      if (
        provider === "vercel" &&
        new URL(request.url).searchParams.get("credential") === "workspace"
      ) {
        const key = await tokenProviderState(
          context.organizationId,
          provider,
          userId
        );
        const oauth = await getOAuthConnection(
          context.organizationId,
          provider,
          userId
        );
        if (!key.connected || oauth) {
          connectionChanged = true;
          return;
        }
        if (
          !(await disconnectIntegration(
            context.organizationId,
            provider,
            userId
          ))
        ) {
          throw new Error("integration_connection_remains");
        }
        return;
      }
      // Both connection methods revoke the caller's own row. Each store verifies
      // removal; failed storage must never be presented as a successful disconnect.
      if (
        isOAuth &&
        !(await deleteOAuthConnection(
          context.organizationId,
          provider,
          userId
        ))
      ) {
        throw new Error("integration_connection_remains");
      }
      if (
        isToken &&
        !(await disconnectIntegration(
          context.organizationId,
          provider,
          userId
        ))
      ) {
        throw new Error("integration_connection_remains");
      }
    });
  } catch {
    return NextResponse.json({ error: "disconnect_failed" }, { status: 503 });
  }
  if (connectionChanged) {
    return NextResponse.json({ error: "connection_changed" }, { status: 409 });
  }
  return NextResponse.json({ provider, connected: false });
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  if (!isOAuthProviderId(provider)) {
    return NextResponse.json({ error: "unknown_provider" }, { status: 404 });
  }
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  const entitlements = await getWorkspaceEntitlements(context.organizationId, runDb);
  if (!entitlements.canConnectIntegrations) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }
  if (!isOAuthProviderConfigured(provider)) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  return NextResponse.json({ provider, ready: true });
}
