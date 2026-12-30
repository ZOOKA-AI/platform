import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatLayout from "@/app/(chat)/layout";
import { useSidebar } from "@/components/ui/sidebar";
import { requireTestValue } from "@/tests/helpers/require-test-value";

type SidebarReader = (props: { children: ReactNode }) => Promise<ReactNode>;

const mocks = vi.hoisted(() => ({
  reader: null as SidebarReader | null,
  workspace: vi.fn(),
  cookie: vi.fn(),
  billing: vi.fn(),
  entitlements: vi.fn(),
  platformRole: vi.fn(),
  appSidebar: vi.fn(),
  billingProvider: vi.fn(
    ({ children }: { children: ReactNode; value: Record<string, unknown> }) =>
      children
  ),
  navContext: null as ReturnType<typeof useSidebar> | null,
  pageContext: null as ReturnType<typeof useSidebar> | null,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mocks.cookie }),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.workspace,
}));
vi.mock("@/lib/db/queries", () => ({ getWorkspaceBilling: mocks.billing }));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/auth/platform-role", () => ({
  getPlatformRole: mocks.platformRole,
}));
vi.mock("@/lib/auth/platform-role-policy", () => ({
  platformRoleSatisfies: () => false,
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/saas/plans", () => ({ workspacePlans: {} }));
vi.mock("@/lib/workspace-name", () => ({
  displayWorkspaceName: (name: string) => name,
}));

// Capture the real async layout reader without adding exports to a Next layout.
// Tenant transaction scheduling has its own tests; this regression exercises the
// actual reader's branch and real React sidebar context during server rendering.
vi.mock("@/lib/db/request-tenant", () => ({
  withTenantPage: (reader: SidebarReader) => {
    mocks.reader = reader;
    return reader;
  },
}));

vi.mock("@/components/app-sidebar", () => ({
  AppSidebar: () => {
    mocks.appSidebar();
    const sidebar = useSidebar();
    mocks.navContext = sidebar;
    return createElement("nav", {
      "data-testid": "app-sidebar",
      "data-state": sidebar.state,
    });
  },
}));
vi.mock("@/components/billing-provider", () => ({
  BillingProvider: mocks.billingProvider,
}));
vi.mock("@/components/brand/background-scene", () => ({
  BackgroundScene: () => null,
}));
vi.mock("@/components/mobile-bottom-nav", () => ({
  MobileBottomNav: () => null,
}));
vi.mock("@/components/data-stream-provider", () => ({
  DataStreamProvider: ({ children }: { children: ReactNode }) => children,
}));

function SidebarConsumer() {
  const sidebar = useSidebar();
  mocks.pageContext = sidebar;
  return createElement("output", {
    "data-testid": "page-sidebar-state",
    "data-state": sidebar.state,
    "data-open": String(sidebar.open),
  });
}

async function renderLayoutChild(children: ReactNode) {
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  expect(isValidElement(ChatLayout({ children }))).toBe(true);
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  expect(mocks.reader).toBeTypeOf("function");
  // Do not wrap the child in a provider here: the production layout must supply it.
  return renderToStaticMarkup(
    await requireTestValue(mocks.reader)({ children })
  );
}

function workspace() {
  const user = {
    id: "qa-user",
    organizationId: "qa-workspace",
    type: "regular",
  };
  return {
    user,
    session: { user },
    organizationId: user.organizationId,
    role: "owner",
    workspace: { id: user.organizationId, name: "QA workspace" },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.navContext = null;
  mocks.pageContext = null;
  mocks.workspace.mockResolvedValue(null);
  mocks.cookie.mockReturnValue(undefined);
  mocks.billing.mockResolvedValue(null);
  mocks.entitlements.mockResolvedValue({
    isPaid: false,
    canConnectIntegrations: true,
    canUseAgentMode: false,
    agentRunsRemaining: 0,
  });
  mocks.platformRole.mockResolvedValue(null);
});

describe("chat layout sidebar context", () => {
  it("passes Free connector access separately from paid Agent access", async () => {
    mocks.workspace.mockResolvedValue(workspace());
    await renderLayoutChild(createElement(SidebarConsumer));

    const value = mocks.billingProvider.mock.calls[0]?.[0].value;
    expect(value).toMatchObject({
      isGuest: false,
      canConnectIntegrations: true,
      hasAgentPlan: false,
      canUseAgentMode: false,
    });
  });

  it("does not pass connector access to a guest workspace", async () => {
    const guestWorkspace = workspace();
    guestWorkspace.user.type = "guest";
    mocks.workspace.mockResolvedValue(guestWorkspace);
    await renderLayoutChild(createElement(SidebarConsumer));

    expect(mocks.billingProvider.mock.calls[0]?.[0].value).toMatchObject({
      isGuest: true,
      canConnectIntegrations: false,
    });
  });

  it("keeps a sidebar consumer renderable when workspace context is absent", async () => {
    const html = await renderLayoutChild(createElement(SidebarConsumer));

    expect(html).toContain('data-testid="page-sidebar-state"');
    expect(html).toContain('data-state="expanded"');
    expect(mocks.pageContext?.open).toBe(true);
    expect(mocks.appSidebar).not.toHaveBeenCalled();
    expect(mocks.billingProvider).not.toHaveBeenCalled();
    expect(mocks.billing).not.toHaveBeenCalled();
    expect(mocks.entitlements).not.toHaveBeenCalled();
    expect(mocks.platformRole).not.toHaveBeenCalled();
  });

  it("preserves public page geometry without displaying authenticated navigation", async () => {
    const html = await renderLayoutChild(
      createElement("main", { id: "public-page" }, "Public landing page")
    );
    const wrapperClasses =
      html.match(/<div class="([^"]*)"/)?.[1].split(/\s+/) ?? [];

    expect(wrapperClasses).toContain("contents");
    expect(wrapperClasses).not.toContain("flex");
    expect(html).toContain('<main id="public-page">Public landing page</main>');
    expect(html).not.toContain('data-testid="app-sidebar"');
    expect(mocks.billingProvider).not.toHaveBeenCalled();
  });

  it.each([
    { cookie: undefined, open: true, state: "expanded" },
    { cookie: "false", open: false, state: "collapsed" },
  ])(
    "shares $state sidebar state between authenticated navigation and page content",
    async ({ cookie, open, state }) => {
      mocks.workspace.mockResolvedValue(workspace());
      mocks.cookie.mockImplementation((name: string) =>
        name === "sidebar_state" && cookie !== undefined
          ? { value: cookie }
          : undefined
      );

      const html = await renderLayoutChild(createElement(SidebarConsumer));

      expect(html).toContain(`data-testid="app-sidebar" data-state="${state}"`);
      expect(html).toContain(
        `data-testid="page-sidebar-state" data-state="${state}" data-open="${open}"`
      );
      expect(mocks.navContext).toBe(mocks.pageContext);
      expect(mocks.pageContext?.open).toBe(open);
      expect(mocks.billingProvider).toHaveBeenCalledOnce();
      expect(mocks.billing).toHaveBeenCalledWith("qa-workspace");
      expect(mocks.entitlements).toHaveBeenCalledWith("qa-workspace");
    }
  );
});
