import { Writable } from "node:stream";
import type { ReactNode } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AdminCommandPage from "@/app/(chat)/admin/command/page";
import SovereignAgentPage from "@/app/(chat)/admin/sovereign/page";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  billing: vi.fn(),
  entitlements: vi.fn(),
  phase: vi.fn(),
  getWorkspaceContext: vi.fn(),
  getLang: vi.fn(),
  readPlatformRole: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/app/(auth)/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/admin/sections", () => ({ getBilling: mocks.billing }));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: mocks.phase }));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.getWorkspaceContext,
}));
vi.mock("@/lib/i18n", () => ({ getLang: mocks.getLang }));
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: mocks.readPlatformRole }) }),
    }),
    insert: () => ({ values: () => Promise.resolve() }),
  }),
}));
vi.mock("@/components/agent-console", () => ({
  AgentConsole: ({
    plan,
    used,
    limit,
  }: {
    plan: string;
    used: number;
    limit: number;
  }) => `Chat: ${plan} ${used}/${limit}`,
}));
vi.mock("@/components/agent-command-console", () => ({
  AgentCommandConsole: () => "Commands",
}));
vi.mock("@/components/agent-browser-dock", () => ({
  AgentBrowserDock: () => "Browser",
}));

const userId = "00000000-0000-4000-8000-000000000001";

function renderPage(page: ReactNode) {
  return new Promise<string>((resolve, reject) => {
    let html = "";
    const output = new Writable({
      write(chunk, _encoding, callback) {
        html += chunk.toString();
        callback();
      },
    });
    output.once("finish", () => resolve(html));
    output.once("error", reject);
    const stream = renderToPipeableStream(page, {
      onAllReady: () => stream.pipe(output),
      onShellError: reject,
      onError: reject,
    });
  });
}

describe("Sovereign Agent access", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: userId } });
    mocks.getWorkspaceContext.mockResolvedValue({
      user: { id: userId },
      organizationId: "owner-workspace",
      role: "owner",
    });
    mocks.getLang.mockResolvedValue("en");
    mocks.billing.mockResolvedValue({ plan: "pro", agentRuns: 3 });
    mocks.phase.mockImplementation(
      async (_context: unknown, work: () => Promise<unknown>) => work()
    );
    mocks.entitlements.mockImplementation(
      async (
        _organizationId: string,
        phase: (work: () => Promise<unknown>) => Promise<unknown>
      ) => phase(async () => ({ plan: "pro", grant: "subscription" }))
    );
  });

  it("sends a visitor without a workspace session to login before reading billing", async () => {
    mocks.getWorkspaceContext.mockResolvedValue(null);
    await expect(SovereignAgentPage()).rejects.toMatchObject({
      digest: expect.stringContaining("/login"),
    });
    expect(mocks.billing).not.toHaveBeenCalled();
    expect(mocks.entitlements).not.toHaveBeenCalled();
    expect(mocks.phase).not.toHaveBeenCalled();
  });

  it.each([
    { label: "workspace owner", rows: [] },
    { label: "delegated platform admin", rows: [{ role: "admin" }] },
  ])(
    "denies direct access for a $label without a super-admin grant",
    async ({ rows }) => {
      mocks.readPlatformRole.mockResolvedValue(rows);
      await expect(SovereignAgentPage()).rejects.toThrow(
        "NEXT_HTTP_ERROR_FALLBACK;404"
      );
      expect(mocks.billing).not.toHaveBeenCalled();
      expect(mocks.entitlements).not.toHaveBeenCalled();
      expect(mocks.phase).not.toHaveBeenCalled();
    }
  );

  it("uses the authenticated owner's workspace for the existing consoles", async () => {
    mocks.readPlatformRole.mockResolvedValue([{ role: "super_admin" }]);
    mocks.getLang.mockResolvedValue("ar");
    const html = await renderPage(await SovereignAgentPage());
    expect(html).toContain("وكيل زوكا السيادي");
    expect(html).toContain("Commands");
    expect(html).toContain("Browser");
    expect(html).toContain('href="/workspace/commander"');
    expect(mocks.billing).toHaveBeenCalledWith("owner-workspace");
    expect(mocks.entitlements).toHaveBeenCalledWith(
      "owner-workspace",
      expect.any(Function)
    );
    expect(mocks.phase).toHaveBeenCalledTimes(2);
    for (const [context] of mocks.phase.mock.calls) {
      expect(context).toEqual({ organizationId: "owner-workspace", userId });
    }
    expect(html).toContain("Chat: Pro 3/500");
    expect(html).toContain('href="/"');
  });

  it.each([
    {
      effectivePlan: "business",
      grant: "owner_testing",
      used: 128,
      expected: "Chat: Business 128/5000",
    },
    {
      effectivePlan: "free",
      grant: "none",
      used: 128,
      expected: "Chat: Free 128/0",
    },
    {
      effectivePlan: "pro",
      grant: "subscription",
      used: 501,
      expected: "Chat: Pro 501/500",
    },
  ])(
    "uses the effective $effectivePlan entitlement instead of stale subscription limits",
    async ({ effectivePlan, grant, used, expected }) => {
      mocks.readPlatformRole.mockResolvedValue([{ role: "super_admin" }]);
      mocks.billing.mockResolvedValue({ plan: "free", agentRuns: used });
      mocks.entitlements.mockResolvedValue({ plan: effectivePlan, grant });
      const html = await renderPage(await SovereignAgentPage());
      expect(html).toContain(expected);
    }
  );

  it("preserves the existing command screen for delegated platform admins", async () => {
    const delegatedUserId = "00000000-0000-4000-8000-000000000002";
    mocks.auth.mockResolvedValue({ user: { id: delegatedUserId } });
    mocks.getWorkspaceContext.mockResolvedValue({
      user: { id: delegatedUserId },
      organizationId: "delegated-workspace",
      role: "owner",
    });
    mocks.readPlatformRole.mockResolvedValue([{ role: "admin" }]);
    const html = await renderPage(await AdminCommandPage());
    expect(mocks.entitlements).toHaveBeenCalledWith(
      "delegated-workspace",
      expect.any(Function)
    );
    expect(mocks.billing).toHaveBeenCalledWith("delegated-workspace");
    expect(mocks.phase).toHaveBeenCalledTimes(2);
    for (const [context] of mocks.phase.mock.calls) {
      expect(context).toEqual({
        organizationId: "delegated-workspace",
        userId: delegatedUserId,
      });
    }
    expect(html).toContain("Super admin agent");
    expect(html).toContain("Commands");
    expect(html).not.toContain('href="/admin/sovereign"');
  });
});
