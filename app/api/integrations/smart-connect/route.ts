import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { PANEL_PROVIDERS, safeReturnPath } from "@/lib/agent/connector-status";
import { isGoogleDriveConfigured } from "@/lib/integrations/google-drive/server";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import { executableProviders } from "@/lib/integrations/executable";
import { connectPlanFor, mcpClientTemplate, N8N_WEBHOOK_TEMPLATE } from "@/lib/integrations/smart-connect";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { CONNECTOR_SPECS } from "@/lib/integrations/connectors/registry";
import { isOAuthProviderConfigured, isOAuthProviderId } from "@/lib/integrations/oauth/config";
import { APP_CONNECT, isAppConnectConfigured, isAppConnectProviderId } from "@/lib/integrations/oauth/app-connect";
import { INTEGRATION_PROVIDERS } from "@/lib/integrations/providers";
import { isTokenProviderId, TOKEN_PROVIDERS } from "@/lib/integrations/token-providers";
import { INTEGRATION_PLAYBOOKS } from "@/lib/integrations/playbooks";

/** The step-by-step guide shown inside the key dialog, so the customer never has to leave it. */
function keyGuide(providerId: string) {
  const playbook = INTEGRATION_PLAYBOOKS.find((entry) => entry.providerId === providerId);
  if (!playbook) return null;
  return {
    credential: { ar: playbook.credentialAr, en: playbook.credentialEn },
    prerequisites: playbook.prerequisites,
    steps: playbook.steps,
  };
}

/**
 * Providers the directory lists: the ones the agent relies on and the MCP connector first, then
 * every catalog provider that is usable today. "Coming soon" entries are not listed as connectable.
 */
function directoryProviders() {
  const catalog = INTEGRATION_PROVIDERS;
  const ids: string[] = [...PANEL_PROVIDERS, "ryze"];
  for (const entry of catalog) {
    if (entry.status !== "coming_soon" && !ids.includes(entry.id)) ids.push(entry.id);
  }
  return { ids, catalog };
}

/** How the Connect button behaves for one provider, decided on the server from real configuration. */
function connectAction(providerId: string, googleConfigured: boolean) {
  if (["google_drive", "gmail", "google_calendar"].includes(providerId)) {
    return googleConfigured ? "consent" : "advanced";
  }
  if (isAppConnectProviderId(providerId) && isAppConnectConfigured(providerId)) {
    return APP_CONNECT[providerId].needsShop ? "shop" : "consent";
  }
  if (isOAuthProviderId(providerId) && isOAuthProviderConfigured(providerId)) return "consent";
  // A pasted credential, verified live by the token route before it is stored.
  if (isTokenProviderId(providerId) || isOAuthProviderId(providerId)) return "token";
  return "advanced";
}

function tokenHint(providerId: string) {
  const spec = CONNECTOR_SPECS.find((entry) => entry.providerId === providerId);
  if (spec) return { ar: spec.credentialHintAr, en: spec.credentialHintEn, docsUrl: spec.docsUrl };
  if (isTokenProviderId(providerId)) {
    const definition = TOKEN_PROVIDERS[providerId];
    return { ar: definition.tokenHint, en: definition.tokenHint, docsUrl: definition.docsUrl };
  }
  return null;
}

/**
 * Everything the Smart Connect UI needs, computed on the server: how each provider connects, the
 * scopes its consent screen asks for, whether a read-only grant exists, and the stored status.
 * No credential, token or secret is read into the response; templates hold placeholders only.
 */
export async function GET(request: Request) {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const url = new URL(request.url);
  const returnTo = safeReturnPath(url.searchParams.get("returnTo"));
  const googleConfigured = isGoogleDriveConfigured();
  const directory = directoryProviders();
  const runDb = integrationDbPhases({ organizationId: context.organizationId, userId: context.user.id });
  const status = await getLiveIntegrationStatus(context.organizationId, { googleConfigured, runDb });
  const executable = await runDb(() => executableProviders(context.organizationId, context.user.id));
  return NextResponse.json(
    {
      canTest: true,
      scope: "user",
      stored: { connected: [...status.connected], needsReconnect: [...status.needsReconnect] },
      // provider → last successful agent tool run (7 days). Dates only; no tool input or output.
      executable,
      upcoming: directory.catalog
        .filter((entry) => entry.status === "coming_soon")
        .map(({ id, name, nameAr, category }) => ({ providerId: id, name, nameAr, category })),
      plans: directory.ids.map((providerId) => {
        const entry = directory.catalog.find((item) => item.id === providerId);
        return {
          ...connectPlanFor(providerId, returnTo),
          action: connectAction(providerId, googleConfigured),
          name: entry?.name ?? null,
          nameAr: entry?.nameAr ?? null,
          description: entry?.description ?? null,
          descriptionAr: entry?.descriptionAr ?? null,
          category: entry?.category ?? "dev",
          tokenHint: tokenHint(providerId),
          guide: keyGuide(providerId),
        };
      }),
      templates: { n8n: N8N_WEBHOOK_TEMPLATE, mcp: mcpClientTemplate(url.origin) },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
