import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { setImmediate } from "node:timers/promises";
import { createElement, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/(chat)/workspace/home/page";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

type Workspace = ReturnType<typeof workspace>;
interface Phase {
  organizationId: string;
  userId: string;
  open: boolean;
}

const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  chats: vi.fn(),
  agents: vi.fn(),
  projects: vi.fn(),
  schedules: vi.fn(),
  billing: vi.fn(),
  stripe: vi.fn(),
  live: vi.fn(),
  wallet: vi.fn(),
  provisionWallet: vi.fn(),
  phases: [] as Phase[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/db/tenant", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  tenantScopeEnabled: () => true,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantTransaction: runPhase,
  runInTenantPhase: async (
    actor: Omit<Phase, "open">,
    work: () => Promise<unknown>
  ) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(
      commanderActiveDb(),
      null,
      "a short phase must not nest an open transaction"
    );
    return runPhase(actor, work);
  },
}));
vi.mock("@/lib/db/queries", () => ({
  getChatsByOrganizationId: m.chats,
  getWorkspaceBilling: m.billing,
  getWorkspaceOwnerId: vi.fn(),
  getUserEmailById: vi.fn(),
}));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: vi.fn() }));
vi.mock("@/lib/agents/command-center", () => ({ listAgents: m.agents }));
vi.mock("@/lib/projects/store", () => ({ listProjects: m.projects }));
vi.mock("@/lib/agents/schedule", () => ({ listSchedules: m.schedules }));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: m.live,
}));
vi.mock("@/lib/db/token-wallets", () => ({
  readWallet: m.wallet,
  ensureWalletForCurrentPeriod: m.provisionWallet,
}));
vi.mock("@/lib/billing/owner-testing", () => ({
  isOwnerTestingEmail: () => false,
  ownerTestingEmails: () => new Set(),
}));
vi.mock("@/lib/billing/launch-program", () => ({
  hasLaunchSlot: () => false,
  isLaunchProgramOpen: () => false,
}));
vi.mock("@/lib/saas/subscription-state", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readStripeSubscriptionState: m.stripe,
}));
vi.mock("@/lib/auth/platform-role", () => ({
  getPlatformRole: async () => null,
}));
vi.mock("@/lib/i18n", () => ({
  getLang: async () => "en",
  dirOf: () => "ltr",
  fontOf: () => "sans-serif",
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("next/image", () => ({ default: "img" }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/components/workspace/agent-hub", () => ({ AgentHub: "agent-hub" }));
vi.mock("@/components/workspace-launcher", () => ({
  WorkspaceLauncher: "workspace-launcher",
}));
// WorkspaceStart is a client component that uses React hooks; this test exercises
// server-side deferred tenant reads, not the composer widget.
vi.mock("@/components/workspace-start", () => ({
  WorkspaceStart: "workspace-start",
}));

const requests = new AsyncLocalStorage<Workspace | null>();

function workspace(user = "a", organizationId = "workspace-a") {
  return {
    organizationId,
    role: "member",
    user: {
      id: `user-${user}`,
      email: `${user}@example.invalid`,
      type: "regular",
      organizationId,
    },
    workspace: { id: organizationId, name: `Workspace ${organizationId}` },
  };
}

async function runPhase(
  actor: Omit<Phase, "open">,
  work: () => Promise<unknown>
) {
  const phase = { ...actor, open: true };
  m.phases.push(phase);
  try {
    return await runWithCommanderDb(phase, work);
  } finally {
    phase.open = false;
  }
}

function authenticatedWorkspace() {
  const current = requests.getStore();
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  assert.ok(current);
  return current;
}

async function currentPhase() {
  await setImmediate();
  const current = authenticatedWorkspace();
  const active = commanderActiveDb() as Phase | null;
  return active?.open &&
    active.organizationId === current.organizationId &&
    active.userId === current.user.id
    ? active
    : null;
}

async function requireScopedRead(organizationId: string) {
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  assert.equal(organizationId, authenticatedWorkspace().organizationId);
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  assert.ok(
    await currentPhase(),
    "the deferred read needs its own current actor phase"
  );
}

// Execute real server components only after their parent has resolved, as in
// deferred React rendering. The original Page wrapper has already committed at
// this point; merely wrapping creation of a Suspense element cannot scope reads.
async function renderDeferred(
  node: ReactNode | Promise<ReactNode>
): Promise<ReactNode[]> {
  const resolved = await node;
  if (Array.isArray(resolved)) {
    return (await Promise.all(resolved.map(renderDeferred))).flat();
  }
  if (!isValidElement<{ children?: ReactNode }>(resolved)) {
    return [resolved];
  }
  await setImmediate();
  if (typeof resolved.type === "function") {
    const component = resolved.type as (
      props: unknown
    ) => ReactNode | Promise<ReactNode>;
    return renderDeferred(component(resolved.props));
  }
  return [resolved, ...(await renderDeferred(resolved.props.children))];
}

const render = (context: Workspace | null) =>
  requests.run(context, () => renderDeferred(createElement(HomePage)));
const text = (nodes: ReactNode[]) =>
  nodes
    .filter((node) => typeof node === "string" || typeof node === "number")
    .join(" ");

beforeEach(() => {
  vi.clearAllMocks();
  m.phases.length = 0;
  m.workspace.mockImplementation(async () => requests.getStore() ?? null);
  m.chats.mockImplementation(async ({ organizationId, userId }) => {
    const current = authenticatedWorkspace();
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(organizationId, current.organizationId);
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(userId, current.user.id);
    // Model RLS's silent empty result without a live tenant context. This is the
    // observed failure mode, not a forced exception that the section can swallow.
    return {
      chats: (await currentPhase())
        ? [
            {
              id: `chat-${userId}`,
              title: `Saved chat for ${userId}`,
              createdAt: new Date(0),
            },
          ]
        : [],
      hasMore: false,
    };
  });
  m.agents.mockImplementation(async (org) => {
    await requireScopedRead(org);
    return [
      {
        id: "agent-a",
        displayName: "My saved agent",
        role: "assistant",
        status: "active",
        lastSeenAt: null,
      },
    ];
  });
  m.projects.mockImplementation(async (org) => {
    await requireScopedRead(org);
    return [
      {
        id: "project-a",
        name: "My saved project",
        summary: "",
        status: "active",
      },
    ];
  });
  m.schedules.mockImplementation(async (org, _limit, viewerUserId) => {
    await requireScopedRead(org);
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(viewerUserId, authenticatedWorkspace().user.id);
    return [
      {
        id: "schedule-a",
        title: "My scheduled task",
        enabled: true,
        nextRunAt: new Date("2099-01-01"),
      },
    ];
  });
  m.billing.mockImplementation(async (org) => {
    await requireScopedRead(org);
    return {
      subscription: {
        plan: "pro",
        status: "active",
        periodEnd: new Date(0),
        externalSubscriptionId: `synthetic-${org}`,
      },
      usage: { agentRuns: 0 },
    };
  });
  m.stripe.mockImplementation(async () => {
    await setImmediate();
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(
      commanderActiveDb(),
      null,
      "Stripe reconciliation must run after the billing phase commits"
    );
    return { status: "active", currentPeriodEnd: new Date("2099-01-01") };
  });
  m.live.mockImplementation(async (org, { runDb }) => {
    const current = authenticatedWorkspace();
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(runDb.actor, {
      organizationId: current.organizationId,
      userId: current.user.id,
    });
    await runDb(() => requireScopedRead(org));
    await setImmediate();
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(
      commanderActiveDb(),
      null,
      "provider validation must run outside its database phase"
    );
    return { connected: new Set(["github"]), needsReconnect: new Set() };
  });
  // These existing billing helpers have their own explicit organization SQL and
  // separate client; wrapping their calls cannot bind that client to ALS.
  const wallet = async (org: string) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(org, authenticatedWorkspace().organizationId);
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(commanderActiveDb(), null);
    return { weighted_remaining: 100 };
  };
  m.wallet.mockImplementation(wallet);
  m.provisionWallet.mockImplementation(wallet);
});

afterEach(() => vi.restoreAllMocks());

describe("workspace home deferred tenant reads", () => {
  it("returns the Suspense shell before resolving the workspace or opening a transaction", () => {
    expect(isValidElement(HomePage())).toBe(true);
    expect(m.workspace).not.toHaveBeenCalled();
    expect(m.phases).toHaveLength(0);
  });

  it("renders real recent chats and schedules after the shell's transaction has ended", async () => {
    const content = text(await render(workspace()));
    expect(content).toContain("Saved chat for user-a");
    expect(content).toContain("My scheduled task");
    expect(content).toContain("My saved agent");
    expect(content).not.toContain("No conversations yet.");
    expect(content).not.toContain("This section could not load.");
    expect(m.stripe).toHaveBeenCalledOnce();
    expect(m.live).toHaveBeenCalledOnce();
    expect(m.provisionWallet).toHaveBeenCalledWith("workspace-a", "pro");
    expect(m.phases.every((phase) => !phase.open)).toBe(true);
    expect(commanderActiveDb()).toBeNull();
  });

  it("preserves the current user and workspace across concurrent deferred renders", async () => {
    const contexts = [
      workspace("a"),
      workspace("b"),
      workspace("c", "workspace-c"),
    ];
    const outputs = await Promise.all(contexts.map(render));
    for (const [index, nodes] of outputs.entries()) {
      const content = text(nodes);
      expect(content).toContain(`Saved chat for ${contexts[index].user.id}`);
      for (const other of contexts.filter(
        (_, otherIndex) => otherIndex !== index
      )) {
        expect(content).not.toContain(`Saved chat for ${other.user.id}`);
      }
    }
    expect(m.billing).toHaveBeenCalledTimes(3);
    expect(m.stripe).toHaveBeenCalledTimes(3);
    expect(m.phases.every((phase) => !phase.open)).toBe(true);
    expect(commanderActiveDb()).toBeNull();
  });

  it("renders a failed chat read as unavailable while keeping the other cards usable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.chats.mockImplementation(async ({ organizationId }) => {
      await requireScopedRead(organizationId);
      throw new Error("Synthetic database read failure");
    });
    const content = text(await render(workspace()));
    expect(content).toContain("This section could not load.");
    expect(content).toContain("My scheduled task");
    expect(content).toContain("My saved project");
    expect(content).not.toContain("No conversations yet.");
    expect(m.phases.every((phase) => !phase.open)).toBe(true);
  });

  it("redirects unauthenticated requests before reading tenant data", async () => {
    await expect(render(null)).rejects.toThrow("redirect:/login");
    expect(m.chats).not.toHaveBeenCalled();
    expect(m.billing).not.toHaveBeenCalled();
    expect(m.live).not.toHaveBeenCalled();
    expect(m.wallet).not.toHaveBeenCalled();
    expect(m.phases).toHaveLength(0);
  });
});
