import type { ExpectStatic } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commanderActiveDb,
  commanderContextEnded,
  runWithCommanderDb,
} from "@/lib/db/tenant-context";

const m = vi.hoisted(() => ({
  billing: vi.fn(),
  owner: vi.fn(),
  email: vi.fn(),
  launchSlot: vi.fn(),
  member: vi.fn(),
  stripe: vi.fn(),
  ownerTesting: false,
  launchOpen: false,
  commitWait: undefined as Promise<void> | undefined,
  commitStarted: vi.fn(),
  commitFails: false,
  expectedProviderDb: null as unknown,
}));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: m.billing,
  getWorkspaceOwnerId: m.owner,
  getUserEmailById: m.email,
  getWorkspaceForUser: m.member,
  trackWorkspaceUsage: vi.fn(),
}));
vi.mock("@/lib/saas/stripe", () => ({
  getStripe: () => ({ subscriptions: { retrieve: m.stripe } }),
}));
vi.mock("@/lib/billing/owner-testing", () => ({
  ownerTestingEmails: () =>
    new Set(m.ownerTesting ? ["synthetic-owner@example.invalid"] : []),
  isOwnerTestingEmail: (email: unknown) =>
    m.ownerTesting && email === "synthetic-owner@example.invalid",
}));
vi.mock("@/lib/billing/launch-program", () => ({
  isLaunchProgramOpen: () => m.launchOpen,
  hasLaunchSlot: m.launchSlot,
}));

import {
  type EntitlementDbPhase,
  getWorkspaceEntitlements,
} from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";
import { checkQuota } from "@/lib/saas/quota";
import { clearStripeStateCache } from "@/lib/saas/subscription-state";

const NOW = new Date("2026-12-08T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const identity = { organizationId: "org-a", userId: "user-a" };
type Phase = typeof identity & { open: boolean };
const phases: Phase[] = [];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const phase: EntitlementDbPhase = async (work) => {
  if (commanderActiveDb()) {
    throw new Error("unexpected_nested_phase");
  }
  const current = { ...identity, open: true };
  const lifetime = { active: true };
  phases.push(current);
  try {
    const result = await runWithCommanderDb(current, work, lifetime);
    m.commitStarted();
    if (m.commitWait) {
      await m.commitWait;
    }
    if (m.commitFails) {
      throw new Error("synthetic_commit_failed");
    }
    return result;
  } finally {
    current.open = false;
    lifetime.active = false;
  }
};

function requireScope(
  expect: ExpectStatic,
  organizationId = identity.organizationId
) {
  expect(commanderContextEnded()).toBe(false);
  expect(commanderActiveDb()).toMatchObject({
    ...identity,
    organizationId,
    open: true,
  });
}

async function fromEndedRequest<T>(work: () => Promise<T>) {
  const start = deferred();
  let result!: Promise<T>;
  await runWithCommanderDb({ request: true }, async () => {
    result = (async () => {
      await start.promise;
      return work();
    })();
  });
  start.resolve();
  return result;
}

function billing(daysExpired = 10) {
  return {
    subscription: {
      plan: "pro",
      status: "active",
      periodEnd: new Date(NOW.getTime() - daysExpired * DAY),
      externalSubscriptionId: "sub_synthetic_only",
    },
    usage: { messages: 2, agentRuns: 4, webSearches: 3 },
  };
}

beforeEach(({ expect }) => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  clearStripeStateCache();
  phases.length = 0;
  m.ownerTesting = false;
  m.launchOpen = false;
  m.commitWait = undefined;
  m.commitFails = false;
  m.expectedProviderDb = null;
  m.billing.mockImplementation(async (organizationId) => {
    requireScope(expect, organizationId);
    return billing();
  });
  m.owner.mockImplementation(async (organizationId) => {
    requireScope(expect, organizationId);
    return identity.userId;
  });
  m.email.mockImplementation(async (userId) => {
    requireScope(expect);
    expect(userId).toBe(identity.userId);
    return "synthetic-owner@example.invalid";
  });
  m.launchSlot.mockImplementation(async (userId) => {
    requireScope(expect);
    expect(userId).toBe(identity.userId);
    return true;
  });
  m.member.mockImplementation(async (userId, organizationId) => {
    requireScope(expect, organizationId);
    expect(userId).toBe(identity.userId);
    return { id: organizationId };
  });
  m.stripe.mockImplementation(async () => {
    expect(commanderActiveDb()).toBe(m.expectedProviderDb);
    if (!m.expectedProviderDb) {
      expect(phases.every((current) => !current.open)).toBe(true);
    }
    return {
      status: "active",
      items: {
        data: [{ current_period_end: (NOW.getTime() + 20 * DAY) / 1000 }],
      },
    };
  });
});
afterEach(() => vi.useRealTimers());

describe("entitlement DB reads and Stripe reconciliation", () => {
  it("commits the expired subscription snapshot before Stripe starts from an ended request context", async () => {
    const entered = deferred(),
      commit = deferred();
    m.commitStarted.mockImplementationOnce(entered.resolve);
    m.commitWait = commit.promise;
    const pending = fromEndedRequest(() =>
      getWorkspaceEntitlements(identity.organizationId, phase)
    );
    await Promise.race([
      entered.promise,
      pending.then(() => {
        throw new Error("entitlement returned before its DB commit");
      }),
    ]);
    expect(m.stripe).not.toHaveBeenCalled();
    expect(phases[0].open).toBe(true);
    commit.resolve();
    await expect(pending).resolves.toMatchObject({
      plan: "pro",
      grant: "subscription",
      canUseAgentMode: true,
      agentRunsRemaining: 496,
    });
    expect(m.stripe).toHaveBeenCalledOnce();
    expect(m.stripe).toHaveBeenCalledWith("sub_synthetic_only");
  });

  it("retains the existing expired-subscription refusal when Stripe confirms cancellation", async () => {
    m.stripe.mockImplementation(async () => {
      expect(commanderActiveDb()).toBeNull();
      return {
        status: "canceled",
        current_period_end: (NOW.getTime() - 9 * DAY) / 1000,
      };
    });
    await expect(
      fromEndedRequest(() =>
        getWorkspaceEntitlements(identity.organizationId, phase)
      )
    ).resolves.toMatchObject({
      plan: "free",
      grant: "none",
      canUseAgentMode: false,
    });
  });

  it.each([1, 10])(
    "keeps the same grace-window fallback when Stripe is unavailable (%i days expired)",
    async (days) => {
      m.billing.mockImplementation(async () => {
        requireScope(expect);
        return billing(days);
      });
      m.stripe.mockImplementation(async () => {
        expect(commanderActiveDb()).toBeNull();
        throw new Error("synthetic unavailable");
      });
      const result = await fromEndedRequest(() =>
        getWorkspaceEntitlements(identity.organizationId, phase)
      );
      expect(result.plan).toBe(days === 1 ? "pro" : "free");
    }
  );

  it.each(["owner_testing", "launch_program"] as const)(
    "preserves the %s grant and scopes its owner/email/slot reads",
    async (grant) => {
      m.ownerTesting = grant === "owner_testing";
      m.launchOpen = grant === "launch_program";
      const result = await fromEndedRequest(() =>
        getWorkspaceEntitlements(identity.organizationId, phase)
      );
      expect(result).toMatchObject({
        plan: "business",
        grant,
        canUseAgentMode: true,
        agentRunsRemaining: workspacePlans.business.monthlyAgentRuns - 4,
      });
      expect(m.owner).toHaveBeenCalledWith(identity.organizationId);
      expect(m.stripe).not.toHaveBeenCalled();
      expect(phases).toHaveLength(1);
      if (m.ownerTesting) {
        expect(m.email).toHaveBeenCalledWith(identity.userId);
      } else {
        expect(m.launchSlot).toHaveBeenCalledWith(identity.userId);
      }
    }
  );

  it("preserves an owner testing grant when its optional usage read fails", async () => {
    m.ownerTesting = true;
    m.billing.mockImplementation(async () => {
      requireScope(expect);
      throw new Error("synthetic billing unavailable");
    });
    await expect(
      fromEndedRequest(() =>
        getWorkspaceEntitlements(identity.organizationId, phase)
      )
    ).resolves.toMatchObject({
      plan: "business",
      grant: "owner_testing",
      agentRunsRemaining: workspacePlans.business.monthlyAgentRuns,
    });
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("does not reconcile if the supplied read transaction fails to commit", async () => {
    m.commitFails = true;
    await expect(
      fromEndedRequest(() =>
        getWorkspaceEntitlements(identity.organizationId, phase)
      )
    ).rejects.toThrow("synthetic_commit_failed");
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("preserves request-owned execution for legacy callers that omit the callback", async () => {
    const legacy = { ...identity, open: true };
    m.expectedProviderDb = legacy;
    const result = await runWithCommanderDb(legacy, () =>
      getWorkspaceEntitlements(identity.organizationId)
    );
    expect(result.plan).toBe("pro");
    expect(phases).toHaveLength(0);
    expect(m.stripe).toHaveBeenCalledOnce();
  });

  it("returns the existing free result for an absent workspace without opening a phase", async () => {
    const opened = vi.fn();
    const runDb: EntitlementDbPhase = (work) => {
      opened();
      return phase(work);
    };
    await expect(getWorkspaceEntitlements(null, runDb)).resolves.toMatchObject({
      plan: "free",
      grant: "none",
    });
    expect(opened).not.toHaveBeenCalled();
    expect(m.stripe).not.toHaveBeenCalled();
  });
});

describe("quota membership and billing reads", () => {
  it("preserves membership refusal before billing or Stripe and uses the trusted actor", async () => {
    m.member.mockImplementation(async (userId, organizationId) => {
      requireScope(expect, organizationId);
      expect(userId).toBe(identity.userId);
      return null;
    });
    const result = await fromEndedRequest(() =>
      checkQuota(identity.userId, "web_search", identity.organizationId, phase)
    );
    expect(result).toEqual({
      allowed: false,
      feature: "web_search",
      limit: 0,
      used: 0,
      remaining: 0,
      organizationId: identity.organizationId,
    });
    expect(m.billing).not.toHaveBeenCalled();
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("reconciles an expired subscription outside scoped membership/billing phases and preserves usage", async () => {
    const result = await fromEndedRequest(() =>
      checkQuota(identity.userId, "web_search", identity.organizationId, phase)
    );
    expect(result).toMatchObject({
      allowed: true,
      plan: "pro",
      used: 3,
      limit: workspacePlans.pro.monthlyWebSearches,
      remaining: workspacePlans.pro.monthlyWebSearches - 3,
    });
    expect(m.member).toHaveBeenCalledWith(
      identity.userId,
      identity.organizationId
    );
    expect(m.stripe).toHaveBeenCalledOnce();
    expect(phases.every((current) => !current.open)).toBe(true);
  });
});
