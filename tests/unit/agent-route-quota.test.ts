// DB boundaries are exercised with a real database in streamed-provider-phases.test.ts.
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_: unknown, work: () => unknown) => work(),
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression for the monthly agent-run budget in app/api/agent/route.ts (#331).
 *
 * The route used to read the month's usage and only write the UsageEvent after
 * the upstream agent answered, so N concurrent requests all saw the same total
 * and all passed. It now reserves the unit with reserveWorkspaceUsage before
 * any work, returns the plan_limit_reached 429 when the reservation is
 * refused, voids the reservation when the run fails, and never records the
 * unit a second time on success.
 *
 * Everything below is mocked: no provider, no network, no database.
 */

const mocks = vi.hoisted(() => ({
  reserve: vi.fn(),
  settle: vi.fn(),
  track: vi.fn(),
  billing: vi.fn(),
  history: vi.fn(),
  append: vi.fn(),
  award: vi.fn(),
  search: vi.fn(),
  fetch: vi.fn(),
  exportDocument: vi.fn(),
  entitlements: vi.fn(),
  /** Simulates the UsageEvent rows the month already holds for this workspace. */
  ledger: [] as { event: string; id: string }[],
}));

vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (fn: unknown) => fn,
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => ({
    organizationId: "org-1",
    role: "owner",
    user: { id: "user-1" },
    session: { user: { id: "user-1", type: "regular" } },
  }),
}));
vi.mock("@/lib/db/queries", () => ({
  appendAgentMessage: mocks.append,
  getAgentHistory: mocks.history,
  getWorkspaceBilling: mocks.billing,
  reserveWorkspaceUsage: mocks.reserve,
  settleWorkspaceUsageReservation: mocks.settle,
  trackWorkspaceUsage: mocks.track,
}));
vi.mock("@/lib/growth/referrals", () => ({ awardFirstTask: mocks.award }));
vi.mock("@/lib/ai/tools/export-document", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tools/export-document")>()),
  createExportDocument: mocks.exportDocument,
}));
vi.mock("@/lib/ai/tools/web-search", () => ({ searchTavily: mocks.search }));
vi.mock("@/lib/saas/quota", () => ({
  checkQuota: async () => ({ allowed: true }),
  recordUsage: vi.fn(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));

// The webhook key is read once, when the route module is first imported.
process.env.AGENT_WEBHOOK_KEY = "test-webhook-key";
delete process.env.AGENT_WEBHOOK_KEY_PREVIEW;
delete process.env.AGENT_WEBHOOK_URL_PREVIEW;
delete process.env.TAVILY_API_KEY;

const post = (exportFormat?: "pdf") =>
  new Request("https://example.test/api/agent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "write the launch plan", exportFormat }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ledger.length = 0;

  mocks.entitlements.mockResolvedValue({ plan: "pro", canUseAgentMode: true });
  mocks.history.mockResolvedValue([]);
  mocks.append.mockResolvedValue(undefined);
  mocks.award.mockResolvedValue(undefined);
  mocks.billing.mockResolvedValue({
    subscription: null,
    usage: { agentRuns: 0 },
  });

  // Same contract as the real helper: check and insert in one locked step.
  mocks.reserve.mockImplementation(
    async (input: {
      event: string;
      limit: number;
      organizationId: string;
      userId: string;
    }) => {
      const used = mocks.ledger.length;
      if (!(input.limit > 0) || used >= input.limit) {
        return { allowed: false, used };
      }
      const id = `reservation-${mocks.ledger.length + 1}`;
      mocks.ledger.push({ event: input.event, id });
      return { allowed: true, reservationId: id, used };
    }
  );
  mocks.settle.mockImplementation(
    async (input: {
      reservationId: string;
      outcome: "keep" | "void" | "failed";
    }) => {
      if (input.outcome === "void") {
        const index = mocks.ledger.findIndex(
          (row) => row.id === input.reservationId
        );
        if (index >= 0) {
          mocks.ledger.splice(index, 1);
        }
      }
    }
  );
  mocks.track.mockImplementation(async (input: { event: string }) => {
    mocks.ledger.push({
      event: input.event,
      id: `tracked-${mocks.ledger.length + 1}`,
    });
  });

  mocks.fetch.mockResolvedValue(
    new Response(
      JSON.stringify({ ok: true, reply: "here is the plan", steps: 2 }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      }
    )
  );
  vi.stubGlobal("fetch", mocks.fetch);
});

describe("agent route monthly agent-run quota", () => {
  it("returns the same 429 when the reservation is refused and calls no provider", async () => {
    // The month already holds the whole Pro allowance of 500 agent runs.
    mocks.ledger.push(
      ...Array.from({ length: 500 }, (_, index) => ({
        event: "agent_run",
        id: `old-${index}`,
      }))
    );
    const { POST } = await import("@/app/api/agent/route");

    const response = await POST(post());

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: "plan_limit_reached",
      plan: "pro",
      limit: 500,
      used: 500,
      upgrade: "/workspace/billing",
    });
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).toHaveBeenCalledWith({
      organizationId: "org-1",
      userId: "user-1",
      event: "agent_run",
      limit: 500,
    });
    // Nothing ran and nothing was billed: no provider call, no second write.
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.ledger).toHaveLength(500);
  });

  it("records exactly one unit for a successful run", async () => {
    const { POST } = await import("@/app/api/agent/route");

    const response = await POST(post());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      reply: "here is the plan",
      plan: "pro",
      limit: 500,
      used: 1,
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    // The reservation itself is the record: no keep settle, no second insert.
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.ledger).toEqual([{ event: "agent_run", id: "reservation-1" }]);
  });

  it("voids the reservation when the run fails before doing work", async () => {
    mocks.fetch.mockRejectedValue(new Error("upstream unreachable"));
    const { POST } = await import("@/app/api/agent/route");

    const response = await POST(post());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "agent_unreachable" });
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith({
      reservationId: "reservation-1",
      organizationId: "org-1",
      outcome: "void",
    });
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.ledger).toEqual([]);
  });

  it("voids the reservation when the provider answers with an error", async () => {
    mocks.fetch.mockResolvedValue(new Response("nope", { status: 500 }));
    const { POST } = await import("@/app/api/agent/route");

    const response = await POST(post());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "agent_error",
      status: 500,
    });
    expect(mocks.settle).toHaveBeenCalledWith({
      reservationId: "reservation-1",
      organizationId: "org-1",
      outcome: "void",
    });
    expect(mocks.ledger).toEqual([]);
  });

  it("voids the reservation when the request is aborted or times out", async () => {
    const abort = new Error("The operation was aborted due to timeout");
    abort.name = "TimeoutError";
    mocks.fetch.mockRejectedValue(abort);
    const { POST } = await import("@/app/api/agent/route");

    const response = await POST(post());

    expect(response.status).toBe(502);
    expect(mocks.settle).toHaveBeenCalledWith({
      reservationId: "reservation-1",
      organizationId: "org-1",
      outcome: "void",
    });
    expect(mocks.ledger).toEqual([]);
  });

  it("logs a failed void instead of hiding it, and still returns the real failure", async () => {
    mocks.fetch.mockRejectedValue(new Error("upstream unreachable"));
    mocks.settle.mockRejectedValue(new Error("deadlock detected"));
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { POST } = await import("@/app/api/agent/route");

    const response = await POST(post());

    // The caller gets the true cause, not the accounting error.
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "agent_unreachable" });
    // The over-count is recorded, not swallowed.
    expect(errors).toHaveBeenCalledWith(
      "Failed to void agent-run reservation",
      expect.objectContaining({
        reservationId: "reservation-1",
        organizationId: "org-1",
        error: "deadlock detected",
      })
    );
    errors.mockRestore();
  });
});

describe("agent route document reservations", () => {
  const documentReply = () =>
    Response.json(
      {
        reply: JSON.stringify({
          title: "تقرير",
          blocks: [{ type: "paragraph", text: "نتيجة الاختبار" }],
        }),
      },
      { headers: { "Content-Type": "text/plain;charset=UTF-8" } }
    );

  it("exports the final reserved run and rejects a replay without charging again", async () => {
    mocks.ledger.push(
      ...Array.from({ length: 499 }, (_, index) => ({
        event: "agent_run",
        id: `old-${index}`,
      }))
    );
    mocks.entitlements.mockImplementation(async () => ({
      plan: "pro",
      canUseAgentMode: mocks.ledger.length < 500,
    }));
    const execute = vi
      .fn()
      .mockResolvedValue({ path: "/api/files/org-1/exports/report.pdf" });
    mocks.exportDocument.mockReturnValue({ execute });
    mocks.fetch.mockImplementation(async () => documentReply());
    const { POST } = await import("@/app/api/agent/route");

    const first = await POST(post("pdf"));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      reply: "[تنزيل PDF](/api/files/org-1/exports/report.pdf)",
      used: 500,
    });
    expect(mocks.exportDocument).toHaveBeenCalledWith({
      organizationId: "org-1",
      userId: "user-1",
      authorizedAgentRun: true,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect((await POST(post("pdf"))).status).toBe(429);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.ledger).toHaveLength(500);
  });

  it("voids a failed export reservation before a successful retry", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ error: "storage" })
      .mockResolvedValueOnce({ path: "/api/files/org-1/exports/report.pdf" });
    mocks.exportDocument.mockReturnValue({ execute });
    mocks.fetch.mockImplementation(async () => documentReply());
    const { POST } = await import("@/app/api/agent/route");

    expect((await POST(post("pdf"))).status).toBe(502);
    expect(mocks.ledger).toHaveLength(0);
    expect((await POST(post("pdf"))).status).toBe(200);
    expect(mocks.ledger).toHaveLength(1);
    expect(mocks.settle).toHaveBeenCalledTimes(1);
  });
});

describe("agent malformed payload handling", () => {
  it("rejects a null request without reserving usage", async () => {
    const { POST } = await import("@/app/api/agent/route");
    const response = await POST(
      new Request("https://example.test/api/agent", {
        method: "POST",
        body: "null",
      })
    );
    expect(response.status).toBe(400);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("voids usage when the upstream returns JSON null", async () => {
    mocks.fetch.mockResolvedValue(new Response("null"));
    const { POST } = await import("@/app/api/agent/route");
    const response = await POST(post("pdf"));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: "agent_bad_response",
    });
    expect(mocks.settle).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "void" })
    );
    expect(mocks.ledger).toHaveLength(0);
  });
});
