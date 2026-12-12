import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import {
  disconnectIntegration,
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

async function tokenProviderState(workspaceId: string, provider: string, userId: string) {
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
  // Match the connection used by the provider probe when both stores have a grant.
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  const { connection, tokenState } = await runDb(async () => {
    const connection = isOAuth
      ? await getOAuthConnection(context.organizationId, provider, context.user.id)
      : null;
    const tokenState = isToken && !connection
      ? await tokenProviderState(context.organizationId, provider, context.user.id)
      : null;
    return { connection, tokenState };
  });
  return NextResponse.json({
    provider,
    configured: !isOAuth || isOAuthProviderConfigured(provider),
    connected: connection !== null || tokenState?.connected === true,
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
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  try {
    await runDb(async () => {
      // Both connection methods revoke the caller's own row. Each store verifies
      // removal; failed storage must never be presented as a successful disconnect.
      if (isOAuth && !(await deleteOAuthConnection(context.organizationId, provider, context.user.id))) {
        throw new Error("integration_connection_remains");
      }
      if (isToken && !(await disconnectIntegration(context.organizationId, provider, context.user.id))) {
        throw new Error("integration_connection_remains");
      }
    });
  } catch {
    return NextResponse.json({ error: "disconnect_failed" }, { status: 503 });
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
