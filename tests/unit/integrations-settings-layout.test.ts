import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationsPage from "@/app/(chat)/settings/integrations/page";
import { INTEGRATION_PLAYBOOKS } from "@/lib/integrations/playbooks";
import { INTEGRATION_PROVIDERS } from "@/lib/integrations/providers";

const fixture = vi.hoisted(() => ({
  lang: "en",
  details: vi.fn(),
  live: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => {
  const context = {
    organizationId: "tenant",
    user: { id: "user-settings", type: "regular" },
    role: "owner",
  };
  return {
    getWorkspaceContext: () => context,
    requireWorkspaceRole: async () => context,
  };
});
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: () => (work: () => Promise<unknown>) => work(),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withTenantPage: (page: unknown) => page,
}));
vi.mock("@/lib/i18n", () => ({
  getLang: () => fixture.lang,
  dirOf: () => (fixture.lang === "ar" ? "rtl" : "ltr"),
  fontOf: () => "sans-serif",
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: () => ({ canConnectIntegrations: true }),
}));
vi.mock("@/lib/integrations/connectors/detail", () => ({
  getConnectorDetails: fixture.details,
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: fixture.live,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: () => true,
}));
vi.mock("@/components/connector-logo", () => ({ ConnectorLogo: () => null }));
vi.mock("@/components/connector-probe-button", () => ({
  ConnectorProbeButton: () => "probe-action",
}));
vi.mock("@/components/smart-connect/smart-connect-center", () => ({
  SmartConnectCenter: () => "smart-directory",
}));
vi.mock("@/components/google-drive-connection-control", () => ({
  GoogleDriveConnectionControl: () => "google-action",
}));
vi.mock("@/components/n8n-connection-control", () => ({
  N8nConnectionControl: () => "n8n-action",
}));
vi.mock("@/components/oauth-connection-control", () => ({
  OAuthConnectionControl: ({ provider }: { provider: string }) =>
    `oauth-action-${provider}`,
}));
vi.mock("@/components/token-connection-control", () => ({
  TokenConnectionControl: ({ provider }: { provider: string }) =>
    `token-action-${provider}`,
}));

async function render(advanced?: string, vercel?: string) {
  return renderToStaticMarkup(
    await IntegrationsPage({
      searchParams: Promise.resolve({ advanced, vercel }),
    })
  );
}

beforeEach(() => {
  fixture.lang = "en";
  vi.clearAllMocks();
  fixture.live.mockResolvedValue({
    connected: new Set(["vercel"]),
    needsReconnect: new Set(["whatsapp"]),
    invalidCredentials: new Set(["whatsapp"]),
  });
  fixture.details.mockResolvedValue(
    new Map([
      [
        "whatsapp",
        {
          account: null,
          lastError: "invalid_credentials",
          scopes: [],
          operations: [],
        },
      ],
    ])
  );
});

describe("integration directory and advanced settings", () => {
  it("only mounts the smart directory on the main page", async () => {
    const html = await render();
    expect(html).toContain("smart-directory");
    expect(html).toContain(
      'href="/settings/integrations?advanced=1#connector-settings"'
    );
    expect(html).not.toContain("data-provider=");
    expect(fixture.details).not.toHaveBeenCalled();
    expect(fixture.live).not.toHaveBeenCalled();
  });

  it.each(["ar", "en"])(
    "keeps every provider and each guide inside its single card (%s)",
    async (lang) => {
      fixture.lang = lang;
      const html = await render("1");
      expect(html).not.toContain("smart-directory");
      const cards = html.match(/<article\b[\s\S]*?<\/article>/g) ?? [];
      expect(cards).toHaveLength(INTEGRATION_PROVIDERS.length);
      for (const { id } of INTEGRATION_PROVIDERS) {
        const matches = cards.filter((card) =>
          card.includes(`data-provider="${id}"`)
        );
        expect(matches, id).toHaveLength(1);
        const guide = INTEGRATION_PLAYBOOKS.find(
          (entry) => entry.providerId === id
        );
        if (guide) {
          expect(matches[0]).toContain(`data-settings="${id}"`);
          expect(matches[0]).toContain(
            lang === "ar" ? "التحقق:" : "Verification:"
          );
        }
      }
      expect(html.match(/<summary\b/g)).toHaveLength(
        html.match(/data-settings=/g)?.length ?? 0
      );
      for (const action of [
        "google-action",
        "n8n-action",
        "oauth-action-github",
        "oauth-action-vercel",
        "oauth-action-meta",
        "oauth-action-linkedin",
        "oauth-action-x",
        "token-action-whatsapp",
        "token-action-instagram",
        "token-action-ryze",
      ]) {
        expect(html.split(action), action).toHaveLength(2);
      }
    }
  );

  it.each(["ar", "en"])(
    "keeps an invalid credential out of the connected state after refresh (%s)",
    async (lang) => {
      fixture.lang = lang;
      const html = await render("whatsapp");
      expect(html.match(/data-provider=/g)).toHaveLength(1);
      expect(html).toContain('data-settings="whatsapp" open');
      expect(html).toContain("probe-action");
      expect(html).toContain("token-action-whatsapp");
      expect(html).not.toContain("invalid_credentials");
      expect(html).not.toContain(lang === "ar" ? ">متصل<" : ">Connected<");
      expect(html).toContain(
        lang === "ar" ? "صحّح بيانات الاتصال" : "Correct connection details"
      );
      expect(html).toContain(
        lang === "ar"
          ? "صيغة بيانات الاتصال المحفوظة غير صحيحة"
          : "Saved connection details have an invalid format"
      );
    }
  );

  it("distinguishes unavailable OAuth from the current Vercel connection", async () => {
    const html = await render("vercel", "unavailable");
    expect(html).toContain("One-click connection to Vercel is unavailable.");
    expect(html).toContain("oauth-action-vercel");
    expect(html).toContain("Connection saved");
    expect(html).toContain("External changes require an enabled tool");
    expect(html).not.toContain("Connected for reading");
    expect(html).not.toContain("oauth-action-github");
    expect(html).toContain("GET /v2/user returns the account.");
  });

  it.each([
    ["gmail", "gmail", "google-action"],
    ["google_calendar", "google_calendar", "google-action"],
    ["instagram", "instagram", "oauth-action-meta"],
    ["ryze", "google_ads", "token-action-ryze"],
    ["n8n", "n8n", "n8n-action"],
  ])(
    "preserves the focused setup route for %s",
    async (advanced, provider, action) => {
      const html = await render(advanced);
      expect(html).not.toContain("smart-directory");
      expect(html.match(/data-provider=/g)).toHaveLength(1);
      expect(html).toContain(`data-settings="${provider}" open`);
      expect(html).toContain(action);
      expect(html).toContain('href="/settings/integrations"');
    }
  );
});

it.each(["ar", "en"])(
  "does not label unknown connection state as disconnected after a status read fails (%s)",
  async (lang) => {
    fixture.lang = lang;
    fixture.live.mockRejectedValueOnce(new Error("private-provider-failure"));
    const html = await render("whatsapp");
    expect(html).toContain('role="alert"');
    expect(html).toContain(
      lang === "ar"
        ? "تعذّر التحقق من حالة الاتصال"
        : "Connection status unavailable"
    );
    expect(html).not.toContain(
      lang === "ar" ? ">غير مربوط<" : ">Not connected<"
    );
    expect(html).not.toContain("private-provider-failure");
    expect(html).toContain(
      'href="/settings/integrations?advanced=whatsapp#connector-settings"'
    );
  }
);

it("keeps known connection status when only the setup-detail query fails", async () => {
  fixture.details.mockRejectedValueOnce(new Error("private-database-failure"));
  const html = await render("vercel");
  expect(html).toContain("Connection saved");
  expect(html).toContain("Connection details unavailable");
  expect(html).not.toContain("private-database-failure");
});
