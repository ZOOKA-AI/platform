import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspacePlans } from "@/lib/saas/plans";
import { requireTestFixture } from "./require-test-fixture";

type UsageEvent = "chat_message" | "agent_run";
interface ReservationInput {
  organizationId: string;
  userId: string;
  event: UsageEvent;
  limit: number;
}
interface SettlementInput {
  organizationId: string;
  reservationId: string;
  outcome: "keep" | "void" | "failed";
}

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  entitlements: vi.fn(),
  billing: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  session: vi.fn(),
  send: vi.fn(),
  record: vi.fn(),
  metering: vi.fn(),
  enterTenant: vi.fn(),
  phase: vi.fn(),
  sequence: [] as string[],
  ledger: [] as {
    id: string;
    organizationId: string;
    userId: string;
    event: UsageEvent;
  }[],
  priorUsage: { chat_message: 0, agent_run: 0 },
  telemetry: { turns: 0, credits: 0 },
  nextId: 0,
}));

vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: mocks.context }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler:
    (handler: (request: Request) => Promise<Response>) =>
    async (request: Request) => {
      mocks.enterTenant();
      return handler(request);
    },
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: mocks.phase }));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: mocks.billing,
  reserveWorkspaceUsage: mocks.reserve,
  settleWorkspaceUsageReservation: mocks.settle,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/base44/store", () => ({
  ensureBase44Session: mocks.session,
  getBase44UsageThisMonth: mocks.metering,
  recordBase44Turn: mocks.record,
}));
vi.mock("@/lib/base44/agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/base44/agent")>()),
  isBase44AgentConfigured: () => true,
  sendBase44Message: mocks.send,
}));

import { GET, POST } from "@/app/api/base44/agent/route";
import { Base44AgentError } from "@/lib/base44/agent";

const context = {
  organizationId: "org-1",
  role: "owner",
  user: { id: "user-1" },
};
const entitlements = {
  plan: "pro",
  grant: "subscription",
  isPaid: true,
  canUseAgentMode: true,
  canConnectIntegrations: true,
  agentRunsRemaining: workspacePlans.pro.monthlyAgentRuns,
  messagesLimit: workspacePlans.pro.monthlyMessages,
};
const reply = {
  messageId: "reply-1",
  content: "Here is the requested plan.",
  usage: { promptTokens: 12, completionTokens: 20, creditsCharged: 0.25 },
};
const post = () =>
  new Request("https://example.test/api/base44/agent", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-request-id": "base44-quota-test",
    },
    body: JSON.stringify({
      message: "Prepare the launch plan",
      organizationId: "untrusted-org",
    }),
  });
const used = (event: UsageEvent) =>
  mocks.priorUsage[event] +
  mocks.ledger.filter(
    (row) =>
      row.organizationId === context.organizationId && row.event === event
  ).length;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.phase.mockImplementation(async (_context, work) => {
    const ledger = mocks.ledger.map((row) => ({ ...row }));
    const telemetry = { ...mocks.telemetry };
    try {
      return await work();
    } catch (error) {
      mocks.ledger.splice(0, mocks.ledger.length, ...ledger);
      Object.assign(mocks.telemetry, telemetry);
      throw error;
    }
  });
  vi.stubEnv("BASE44_AGENT_ALLOW_ALL", "false");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.sequence.length = 0;
  mocks.ledger.length = 0;
  mocks.nextId = 0;
  mocks.priorUsage.chat_message = 0;
  mocks.priorUsage.agent_run = 0;
  mocks.telemetry.turns = 0;
  mocks.telemetry.credits = 0;
  mocks.context.mockResolvedValue(context);
  mocks.entitlements.mockResolvedValue(entitlements);
  mocks.billing.mockImplementation(async () => ({
    subscription: null,
    usage: {
      messages: used("chat_message"),
      agentRuns: used("agent_run"),
      webSearches: 0,
    },
  }));
  // Model the helper's atomic check-and-insert contract, separately for each
  // shared quota. Database locking itself is covered by usage-reservation-concurrency.
  mocks.reserve.mockImplementation(async (input: ReservationInput) => {
    mocks.sequence.push(`reserve:${input.event}`);
    const count = used(input.event);
    if (!(input.limit > 0) || count >= input.limit) {
      return { allowed: false, used: count };
    }
    const id = `reservation-${++mocks.nextId}`;
    mocks.ledger.push({
      id,
      organizationId: input.organizationId,
      userId: input.userId,
      event: input.event,
    });
    return { allowed: true, reservationId: id, used: count };
  });
  mocks.settle.mockImplementation(async (input: SettlementInput) => {
    if (input.outcome !== "keep") {
      const index = mocks.ledger.findIndex(
        (row) =>
          row.id === input.reservationId &&
          row.organizationId === input.organizationId
      );
      if (index >= 0) {
        mocks.ledger.splice(index, 1);
      }
    }
  });
  mocks.session.mockImplementation(async () => {
    mocks.sequence.push("session");
    return { conversationId: "conversation-1", turns: 0, credits: 0 };
  });
  mocks.send.mockImplementation(async () => {
    mocks.sequence.push("send");
    return reply;
  });
  mocks.record.mockImplementation(async (input: { creditsCharged: number }) => {
    mocks.telemetry.turns += 1;
    mocks.telemetry.credits += input.creditsCharged;
  });
  mocks.metering.mockImplementation(async () => ({ ...mocks.telemetry }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Base44 shared plan quotas", () => {
  it("reserves both counters before provider work and keeps exactly one of each for an answer", async () => {
    const response = await POST(post());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      reply: reply.content,
      usage: reply.usage,
      metering: { turns: 1, credits: 0.25 },
      quota: {
        messagesUsed: 1,
        messagesLimit: workspacePlans.pro.monthlyMessages,
      },
    });
    expect(mocks.enterTenant).not.toHaveBeenCalled();
    expect(mocks.phase).toHaveBeenCalledWith(
      { organizationId: "org-1", userId: "user-1" },
      expect.any(Function)
    );
    expect(mocks.sequence).toEqual([
      "reserve:chat_message",
      "reserve:agent_run",
      "session",
      "send",
    ]);
    expect(mocks.reserve).toHaveBeenNthCalledWith(1, {
      organizationId: "org-1",
      userId: "user-1",
      event: "chat_message",
      limit: workspacePlans.pro.monthlyMessages,
    });
    expect(mocks.reserve).toHaveBeenNthCalledWith(2, {
      organizationId: "org-1",
      userId: "user-1",
      event: "agent_run",
      limit: workspacePlans.pro.monthlyAgentRuns,
    });
    expect(mocks.ledger.map((row) => row.event)).toEqual([
      "chat_message",
      "agent_run",
    ]);
    expect(mocks.settle).toHaveBeenCalledTimes(2);
    expect(
      mocks.settle.mock.calls.every(([input]) => input.outcome === "keep")
    ).toBe(true);
    expect(mocks.record).toHaveBeenCalledOnce();
    expect(mocks.record).toHaveBeenCalledWith({
      userId: "user-1",
      organizationId: "org-1",
      creditsCharged: 0.25,
    });
  });

  it("reports the recorded shared usage after the turn instead of adding one to a stale snapshot", async () => {
    mocks.send.mockImplementation(async () => {
      mocks.priorUsage.chat_message = 7; // Another route recorded usage while the provider ran.
      return reply;
    });

    const response = await POST(post());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ quota: { messagesUsed: 8 } });
    expect(used("chat_message")).toBe(8);
    const snapshot = await GET();
    expect(await snapshot.json()).toMatchObject({
      usage: { messagesUsed: 8, turns: 1, credits: 0.25 },
    });
  });

  it("refuses an exhausted message reservation before creating a provider conversation", async () => {
    mocks.priorUsage.chat_message = workspacePlans.pro.monthlyMessages;

    const response = await POST(post());

    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      error: "quota_exhausted",
      used: workspacePlans.pro.monthlyMessages,
    });
    expect(mocks.reserve).toHaveBeenCalledOnce();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.ledger).toEqual([]);
  });

  it("releases the message reservation if the agent allowance was exhausted concurrently", async () => {
    mocks.priorUsage.agent_run = workspacePlans.pro.monthlyAgentRuns;

    const response = await POST(post());

    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      error: "quota_exhausted",
      feature: "agent_run",
      used: workspacePlans.pro.monthlyAgentRuns,
    });
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith({
      organizationId: "org-1",
      reservationId: "reservation-1",
      outcome: "void",
    });
    expect(mocks.ledger).toEqual([]);
  });

  it("reports paid quota exhausted without asking an eligible subscription to upgrade", async () => {
    mocks.entitlements.mockResolvedValue({
      ...entitlements,
      canUseAgentMode: false,
      agentRunsRemaining: 0,
    });
    mocks.priorUsage.agent_run = workspacePlans.pro.monthlyAgentRuns;

    const response = await POST(post());

    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      error: "quota_exhausted",
      feature: "agent_run",
      used: workspacePlans.pro.monthlyAgentRuns,
      limit: workspacePlans.pro.monthlyAgentRuns,
    });
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith({
      organizationId: "org-1",
      reservationId: "reservation-1",
      outcome: "void",
    });
    expect(mocks.ledger).toEqual([]);
  });

  it.each(["chat_message", "agent_run"] as const)(
    "admits only one concurrent request for the last %s unit",
    async (event) => {
      mocks.priorUsage[event] =
        event === "chat_message"
          ? workspacePlans.pro.monthlyMessages - 1
          : workspacePlans.pro.monthlyAgentRuns - 1;
      const responses = await Promise.all(
        Array.from({ length: 8 }, () => POST(post()))
      );

      expect(
        responses.filter((response) => response.status === 200)
      ).toHaveLength(1);
      expect(
        responses.filter((response) => response.status === 402)
      ).toHaveLength(7);
      expect(mocks.session).toHaveBeenCalledOnce();
      expect(mocks.send).toHaveBeenCalledOnce();
      expect(mocks.record).toHaveBeenCalledOnce();
      expect(
        mocks.ledger.filter((row) => row.event === "chat_message")
      ).toHaveLength(1);
      expect(
        mocks.ledger.filter((row) => row.event === "agent_run")
      ).toHaveLength(1);
    }
  );

  it("still enforces the shared agent limit for an owner-testing entitlement", async () => {
    mocks.entitlements.mockResolvedValue({
      ...entitlements,
      plan: "business",
      grant: "owner_testing",
      agentRunsRemaining: 0,
      messagesLimit: workspacePlans.business.monthlyMessages,
    });
    mocks.priorUsage.agent_run = workspacePlans.business.monthlyAgentRuns;

    expect((await POST(post())).status).toBe(402);
    expect(mocks.reserve).toHaveBeenLastCalledWith(
      expect.objectContaining({
        event: "agent_run",
        limit: workspacePlans.business.monthlyAgentRuns,
      })
    );
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.ledger).toEqual([]);
  });
});

describe("Base44 reservation release", () => {
  it("rolls back the pair when the second reservation throws", async () => {
    const reserve = requireTestFixture(mocks.reserve.getMockImplementation());
    mocks.reserve.mockImplementation(async (input: ReservationInput) => {
      if (input.event === "agent_run") {
        throw new Error("reservation unavailable");
      }
      return reserve(input);
    });

    expect((await POST(post())).status).toBe(502);
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.ledger).toEqual([]);
  });

  it.each(["session", "send", "record", "metering", "billing"] as const)(
    "releases both units after a %s failure",
    async (operation) => {
      mocks[operation].mockRejectedValue(new Error("operation failed"));

      expect((await POST(post())).status).toBe(502);
      expect(mocks.settle).toHaveBeenCalledTimes(2);
      expect(
        mocks.settle.mock.calls.every(([input]) => input.outcome === "void")
      ).toBe(true);
      expect(mocks.ledger).toEqual([]);
    }
  );

  it.each(["", " \n "])(
    "does not charge shared quotas for an empty answer %j",
    async (content) => {
      mocks.send.mockResolvedValue({ ...reply, content });

      const response = await POST(post());

      expect(response.status).toBe(502);
      expect(mocks.record).not.toHaveBeenCalled();
      expect(mocks.ledger).toEqual([]);
    }
  );

  it("preserves the safe provider error response while releasing both reservations", async () => {
    mocks.send.mockRejectedValue(
      new Base44AgentError("private upstream response", 401)
    );

    const response = await POST(post());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "base44_error",
      requestId: "base44-quota-test",
    });
    expect(mocks.ledger).toEqual([]);
    expect(mocks.settle).toHaveBeenCalledTimes(2);
  });

  it("attempts both releases and logs a failed settlement without replacing the provider failure", async () => {
    mocks.send.mockRejectedValue(
      new Base44AgentError("provider unavailable", 503)
    );
    mocks.settle.mockRejectedValueOnce(new Error("settlement unavailable"));

    const response = await POST(post());

    expect(response.status).toBe(503);
    expect(mocks.settle).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith(
      "Failed to settle Base44 usage reservation",
      expect.objectContaining({
        organizationId: "org-1",
        reservationId: "reservation-1",
        outcome: "void",
      })
    );
  });

  it("a failed attempt followed by a successful retry consumes only one answered turn", async () => {
    mocks.send.mockRejectedValueOnce(new Error("temporary failure"));

    expect((await POST(post())).status).toBe(502);
    expect(mocks.ledger).toEqual([]);
    expect((await POST(post())).status).toBe(200);
    expect(mocks.ledger.map((row) => row.event)).toEqual([
      "chat_message",
      "agent_run",
    ]);
    expect(mocks.telemetry).toEqual({ turns: 1, credits: 0.25 });
  });
});

describe("Base44 route access", () => {
  it("refuses an unauthenticated caller without reserving or reaching the provider", async () => {
    mocks.context.mockResolvedValue(null);
    expect((await POST(post())).status).toBe(401);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("keeps the owner/admin role gate before reservation", async () => {
    mocks.context.mockResolvedValue({ ...context, role: "member" });
    expect((await POST(post())).status).toBe(403);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it("still allows a member under the existing explicit access flag", async () => {
    vi.stubEnv("BASE44_AGENT_ALLOW_ALL", "true");
    mocks.context.mockResolvedValue({ ...context, role: "member" });
    expect((await POST(post())).status).toBe(200);
    expect(mocks.ledger).toHaveLength(2);
  });

  it("refuses a plan without agent access before reservation", async () => {
    mocks.entitlements.mockResolvedValue({
      ...entitlements,
      plan: "free",
      canUseAgentMode: false,
      agentRunsRemaining: 0,
    });
    const response = await POST(post());
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ error: "plan_required" });
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
  });
});
