import { describe, expect, it, vi } from "vitest";
import {
  computerCostUsd,
  creditsForCost,
  isInternalWorkspace,
  type MeteringDeps,
  runMetered,
  VM_OVERHEAD_MS,
} from "@/lib/computer/metering";
import type { ComputerRunResult } from "@/lib/computer/runtime";
import { requireTestFixture } from "./require-test-fixture";

const ORG = "11111111-1111-4111-8111-111111111111";
const ok = (durationMs = 4000): ComputerRunResult => ({
  ok: true,
  runId: "r",
  exitCode: 0,
  stdout: "",
  stderr: "",
  artifacts: [],
  skipped: [],
  durationMs,
});

function deps(over: Partial<MeteringDeps> = {}) {
  const d = {
    holdCredits: vi.fn(async () => ({ ok: true as const, balance: 100 })),
    settleHold: vi.fn(async ({ used }: { used: number }) => ({
      ok: true as const,
      balance: 90,
      duplicate: false,
      credits: used,
    })),
    reserveBudget: vi.fn(async () => ({
      ok: true as const,
      reservationId: "res-1",
      usedMicroUsd: 0,
    })),
    closeBudget: vi.fn(async () => undefined),
    recordCost: vi.fn(async () => undefined),
    ...over,
  };
  return d;
}
const input = {
  organizationId: ORG,
  userId: "u",
  key: "call-1",
  timeoutMs: 60_000,
};

describe("Computer cost model", () => {
  it("prices the worst case from published rates, with the memory minute minimum", () => {
    const worst = computerCostUsd(120_000 + VM_OVERHEAD_MS);
    // 150 s at 1 vCPU + 2 GB, ×1.5 regional factor: under one cent.
    expect(worst).toBeGreaterThan(0.009);
    expect(worst).toBeLessThan(0.012);
    expect(computerCostUsd(1000)).toBeGreaterThan(computerCostUsd(0) - 1e-12);
  });

  it("never sells below cost and charges at least one credit", () => {
    expect(creditsForCost(0.0001, 3)).toBe(1);
    expect(creditsForCost(0.05, 3)).toBe(15);
    expect(creditsForCost(0.05, 1) / 100).toBeGreaterThanOrEqual(0.05);
  });

  it("reads internal workspaces from the configured list only", () => {
    expect(isInternalWorkspace(ORG, undefined)).toBe(false);
    expect(isInternalWorkspace(ORG, ` ${ORG.toUpperCase()} , other `)).toBe(
      true
    );
    // One aggregate budget: only the first listed workspace draws on it.
    expect(isInternalWorkspace(ORG, `other, ${ORG}`)).toBe(false);
    expect(isInternalWorkspace(ORG, "someone-else")).toBe(false);
  });
});

describe("customer runs are paid from the customer's credits", () => {
  it("refuses before any VM when credits are short, and charges nothing", async () => {
    const d = deps({
      holdCredits: vi.fn(async () => ({
        ok: false as const,
        balance: 0,
        reason: "insufficient",
      })),
    });
    const run = vi.fn(async () => ok());
    const out = await runMetered(input, run, d, { internal: false, markup: 3 });
    expect(out).toMatchObject({ ok: false, error: "insufficient_credits" });
    expect(run).not.toHaveBeenCalled();
    expect(d.settleHold).not.toHaveBeenCalled();
  });

  it("holds the worst case, settles to the measured price, and records the cost", async () => {
    const d = deps();
    const run = vi.fn(async () => ok(4000));
    const out = await runMetered(input, run, d, { internal: false, markup: 3 });
    expect(run).toHaveBeenCalledOnce();
    const held = requireTestFixture(
      requireTestFixture(vi.mocked(d.holdCredits).mock.calls[0])[0]
    ).credits;
    expect(
      requireTestFixture(
        requireTestFixture(vi.mocked(d.holdCredits).mock.calls[0])[0]
      ).holdKey
    ).toBe("computer:call-1");
    const used = requireTestFixture(
      requireTestFixture(vi.mocked(d.settleHold).mock.calls[0])[0]
    ).used;
    expect(used).toBeGreaterThanOrEqual(1);
    expect(used).toBeLessThanOrEqual(held);
    expect(out).toMatchObject({
      ok: true,
      billing: { mode: "credits", status: "settled", credits: used },
    });
    expect(d.recordCost).toHaveBeenCalledOnce();
  });

  it("reports the exact settled credits returned by the ledger", async () => {
    const d = deps({
      settleHold: vi.fn(async () => ({
        ok: true as const,
        balance: 100,
        duplicate: false,
        credits: 0,
      })),
    });

    const out = await runMetered(input, async () => ok(), d, {
      internal: false,
      markup: 1,
    });

    expect(d.settleHold).toHaveBeenCalledWith(
      expect.objectContaining({ used: 1 })
    );
    expect(out).toMatchObject({
      ok: true,
      billing: { mode: "credits", status: "settled", credits: 0 },
    });
  });

  it.each([
    {
      label: "a rejected settlement",
      settleHold: async () => ({
        ok: false as const,
        balance: 90,
        reason: "unknown_hold" as const,
      }),
      status: "unconfirmed",
    },
    {
      label: "a ledger error",
      settleHold: async () => {
        throw new Error("ledger unavailable");
      },
      status: "unconfirmed",
    },
    {
      label: "a previously settled hold",
      settleHold: async () => ({
        ok: true as const,
        balance: 90,
        duplicate: true,
        credits: 0,
      }),
      status: "already_settled",
    },
  ])(
    "keeps a completed run and makes no claim about the amount after $label",
    async ({ settleHold, status }) => {
      const d = deps({ settleHold: vi.fn(settleHold) });
      const result = ok();
      const run = vi.fn(async () => result);

      const out = await runMetered(input, run, d, { internal: false });

      expect(out).toMatchObject({
        ok: true,
        result,
        billing: { mode: "credits", status, credits: null },
      });
      expect(run).toHaveBeenCalledOnce();
      expect(d.settleHold).toHaveBeenCalledOnce();
    }
  );

  it("retries a lost ledger reply once and reports the original recorded amount", async () => {
    const settleHold = vi
      .fn<MeteringDeps["settleHold"]>()
      .mockRejectedValueOnce(
        Object.assign(new Error("lost reply"), { code: "CONNECTION_CLOSED" })
      )
      .mockResolvedValueOnce({
        ok: true,
        duplicate: true,
        credits: 0,
        balance: 99,
        settledCredits: 1,
      });
    const run = vi.fn(async () => ok());

    const out = await runMetered(input, run, deps({ settleHold }), {
      internal: false,
    });

    expect(out).toMatchObject({
      ok: true,
      billing: { status: "already_settled", credits: 1 },
    });
    expect(run).toHaveBeenCalledOnce();
    expect(settleHold).toHaveBeenCalledTimes(2);
    expect(settleHold.mock.calls[0]).toEqual(settleHold.mock.calls[1]);
  });

  it("returns a reference for review after two failed closes", async () => {
    const settleHold = vi
      .fn<MeteringDeps["settleHold"]>()
      .mockRejectedValue(
        Object.assign(new Error("storage timeout"), { code: "ETIMEDOUT" })
      );
    const d = deps({ settleHold });
    const run = vi.fn(async () => ok());
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      const out = await runMetered(input, run, d, {
        internal: false,
        markup: 1,
      });

      expect(out).toMatchObject({
        ok: true,
        billing: {
          status: "unconfirmed",
          credits: null,
          reservation: {
            reference: "computer:call-1",
            originalCredits: expect.any(Number),
            requestedCredits: 1,
          },
        },
      });
      expect(run).toHaveBeenCalledOnce();
      expect(settleHold).toHaveBeenCalledTimes(2);
      expect(log).toHaveBeenCalledOnce();
      const event = JSON.parse(String(log.mock.calls[0]?.[0]));
      expect(event).toMatchObject({
        event: "computer_settlement_unconfirmed",
        billingReference: "computer:call-1",
        requestedCredits: 1,
      });
      expect(String(log.mock.calls[0]?.[0])).not.toContain("storage timeout");
    } finally {
      log.mockRestore();
    }
  });

  it("releases the whole hold when the platform failed, not the user's program", async () => {
    const d = deps();
    await runMetered(
      input,
      async () => ({
        ok: false,
        runId: "r",
        error: "runtime_unavailable",
        durationMs: 0,
      }),
      d,
      { internal: false }
    );
    expect(
      requireTestFixture(
        requireTestFixture(vi.mocked(d.settleHold).mock.calls[0])[0]
      ).used
    ).toBe(0);
  });

  it("a retried tool call with the same key never runs or charges twice", async () => {
    const d = deps({
      holdCredits: vi.fn(async () => ({
        ok: true as const,
        balance: 90,
        duplicate: true,
      })),
    });
    const run = vi.fn(async () => ok());
    const out = await runMetered(input, run, d, { internal: false });
    expect(out).toMatchObject({
      ok: false,
      error: "duplicate_run",
      billingReference: "computer:call-1",
    });
    expect(run).not.toHaveBeenCalled();
    expect(d.settleHold).not.toHaveBeenCalled();
  });

  it("an unknown outcome settles at the worst case instead of giving compute away", async () => {
    const d = deps();
    await expect(
      runMetered(
        input,
        async () => {
          throw new Error("boom");
        },
        d,
        { internal: false }
      )
    ).rejects.toThrow("boom");
    expect(
      requireTestFixture(
        requireTestFixture(vi.mocked(d.settleHold).mock.calls[0])[0]
      ).used
    ).toBe(
      requireTestFixture(
        requireTestFixture(vi.mocked(d.holdCredits).mock.calls[0])[0]
      ).credits
    );
  });
});

describe("internal runs draw on the owner's test budget", () => {
  it("refuses before any VM when the month's budget cannot cover the worst case", async () => {
    const d = deps({
      reserveBudget: vi.fn(async () => ({
        ok: false as const,
        usedMicroUsd: 9_999_000,
      })),
    });
    const run = vi.fn(async () => ok());
    const out = await runMetered(input, run, d, {
      internal: true,
      budgetMicroUsd: 10_000_000,
    });
    expect(out).toMatchObject({
      ok: false,
      error: "computer_budget_exhausted",
    });
    expect(run).not.toHaveBeenCalled();
    expect(d.holdCredits).not.toHaveBeenCalled();
  });

  it("reserves the worst case, then closes to the measured cost, and never touches credits", async () => {
    const d = deps();
    const out = await runMetered(input, async () => ok(2000), d, {
      internal: true,
      budgetMicroUsd: 10_000_000,
    });
    expect(out).toMatchObject({
      ok: true,
      billing: { mode: "internal", credits: 0 },
    });
    const reserved = requireTestFixture(
      requireTestFixture(vi.mocked(d.reserveBudget).mock.calls[0])[0]
    ).microUsd;
    const closed = requireTestFixture(
      requireTestFixture(vi.mocked(d.closeBudget).mock.calls[0])[0]
    ).microUsd;
    expect(closed).toBeGreaterThan(0);
    expect(closed).toBeLessThanOrEqual(reserved);
    expect(d.holdCredits).not.toHaveBeenCalled();
  });
});
