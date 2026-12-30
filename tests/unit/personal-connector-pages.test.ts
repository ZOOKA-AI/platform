import assert from "node:assert/strict";
import { Children, isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

interface Actor {
  organizationId: string;
  userId: string;
}
const m = vi.hoisted(() => ({
  userId: "user-a",
  lang: "ar" as "ar" | "en",
  isPlatformAdmin: true,
  phase: (() => undefined) as () => Actor | undefined,
  entitlements: vi.fn(),
  details: vi.fn(),
  live: vi.fn(),
  adminIntegrations: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async () => ({
    organizationId: "workspace-a",
    role: "member",
    user: { id: m.userId, type: "regular" },
  }),
}));
vi.mock("@/lib/db/tenant-client", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const phase = new AsyncLocalStorage<Actor>();
  m.phase = () => phase.getStore();
  return {
    runInTenantPhase: (actor: Actor, work: () => Promise<unknown>) =>
      phase.run(actor, work),
  };
});
vi.mock("@/lib/i18n", () => ({
  getLang: () => m.lang,
  dirOf: (lang: string) => (lang === "ar" ? "rtl" : "ltr"),
  fontOf: () => "sans-serif",
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: m.entitlements,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: () => true,
}));
vi.mock("@/lib/integrations/connectors/detail", () => ({
  getConnectorDetails: m.details,
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: m.live,
}));
vi.mock("@/lib/admin/page-guard", () => ({
  adminPageContext: async () =>
    m.isPlatformAdmin
      ? { organizationId: "workspace-a", userId: m.userId, lang: m.lang }
      : null,
  AdminDenied: () => null,
}));
vi.mock("@/lib/admin/sections", () => ({
  getIntegrations: m.adminIntegrations,
}));

import AdminIntegrationsPage from "@/app/(chat)/admin/integrations/page";
import Page from "@/app/(chat)/settings/integrations/page";
import { ConnectorReturnToChat } from "@/components/connector-return-to-chat";
import { GoogleDriveConnectionControl } from "@/components/google-drive-connection-control";
import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";
import { AdminDenied } from "@/lib/admin/page-guard";

function findProps(
  tree: ReactNode,
  type: unknown
): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  Children.forEach(tree, (child) => {
    if (found || !isValidElement<{ children?: ReactNode }>(child)) {
      return;
    }
    found =
      child.type === type ? child.props : findProps(child.props.children, type);
  });
  return found;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.userId = "user-a";
  m.lang = "ar";
  m.isPlatformAdmin = true;
  const actor = () => ({ organizationId: "workspace-a", userId: m.userId });
  m.entitlements.mockImplementation(async (org, runDb) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(org, "workspace-a");
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(runDb.actor, actor());
    await runDb(async () => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase(), actor());
    });
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase(), undefined);
    return { canConnectIntegrations: true, isPaid: false };
  });
  m.details.mockImplementation(async (org, userId) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase(), { organizationId: org, userId });
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual({ organizationId: org, userId }, actor());
    return new Map();
  });
  m.live.mockImplementation(async (org, { runDb }) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(org, "workspace-a");
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(runDb.actor, actor());
    await runDb(async () => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase(), actor());
    });
    return {
      connected: new Set(m.userId === "user-a" ? ["google_drive"] : []),
      needsReconnect: new Set(),
    };
  });
  m.adminIntegrations.mockImplementation(async (org, userId, runDb) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual({ organizationId: org, userId }, actor());
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(runDb.actor, actor());
    await runDb(async () => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase(), actor());
    });
    return { metrics: [], tables: [] };
  });
});

it.each([
  { userId: "user-a", lang: "ar" as const, connected: true },
  { userId: "user-b", lang: "en" as const, connected: false },
])(
  "renders only $userId's connection and allows personal setup in $lang",
  async ({ userId, lang, connected }) => {
    m.userId = userId;
    m.lang = lang;
    const tree = await Page({
      searchParams: Promise.resolve({ advanced: "1" }),
    });
    expect(tree.props.dir).toBe(lang === "ar" ? "rtl" : "ltr");
    expect(findProps(tree, GoogleDriveConnectionControl)).toMatchObject({
      connected,
      canManage: true,
      configured: true,
    });
    expect(m.details).toHaveBeenCalledExactlyOnceWith("workspace-a", userId);
    const directory = await Page({ searchParams: Promise.resolve({}) });
    expect(findProps(directory, SmartConnectCenter)).toMatchObject({
      canConnectIntegrations: true,
      lang,
    });
    assert.equal(m.phase(), undefined);
  }
);

it("uses the authorized platform admin's personal connector actor", async () => {
  m.userId = "platform-admin-b";
  await AdminIntegrationsPage();
  expect(m.adminIntegrations).toHaveBeenCalledExactlyOnceWith(
    "workspace-a",
    "platform-admin-b",
    expect.any(Function)
  );
  assert.equal(m.phase(), undefined);
});

it.each(["ar", "en"] as const)(
  "preserves a safe chat return on the focused personal setup page (%s)",
  async (lang) => {
    m.lang = lang;
    const tree = await Page({
      searchParams: Promise.resolve({
        advanced: "n8n",
        returnTo: "/chat/pending-123",
      }),
    });
    expect(findProps(tree, ConnectorReturnToChat)).toEqual({
      returnTo: "/chat/pending-123",
      providerId: "n8n",
      lang,
    });
  }
);

it("keeps the original Ryze provider when its setup guide focuses Google Ads", async () => {
  const tree = await Page({
    searchParams: Promise.resolve({
      advanced: "ryze",
      returnTo: "/chat/pending-123",
    }),
  });
  expect(findProps(tree, ConnectorReturnToChat)).toMatchObject({
    providerId: "ryze",
  });
});

it("passes a safe existing chat to the directory and ignores an external return destination", async () => {
  const connected = await Page({
    searchParams: Promise.resolve({ returnTo: "/chat/pending-123" }),
  });
  expect(findProps(connected, SmartConnectCenter)).toMatchObject({
    chatId: "pending-123",
  });
  const unsafe = await Page({
    searchParams: Promise.resolve({
      advanced: "n8n",
      returnTo: "https://other.example/chat/pending-123",
    }),
  });
  expect(findProps(unsafe, ConnectorReturnToChat)).toBeUndefined();
});

it("preserves platform admin refusal before reading personal connection details", async () => {
  m.isPlatformAdmin = false;
  const result = await AdminIntegrationsPage();
  expect(result.type).toBe(AdminDenied);
  expect(m.adminIntegrations).not.toHaveBeenCalled();
});
