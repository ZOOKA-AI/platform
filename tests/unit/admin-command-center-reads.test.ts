import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * One page, ten statements.
 *
 * A cold `/admin` used to fire seventeen statements at once (five series reads, four window reads,
 * four user reads, two approvals, one audit, one probe). The pooler answered some slowly, the ones
 * past six seconds were treated as stuck, and the sections behind them rendered "unavailable" — with
 * a chart showing 0 next to a KPI showing 292, because the two numbers came from different reads.
 *
 * Every call here returns one row carrying both shapes, so the split has to be done by key: if the
 * series and the window are read from the same answer, they cannot disagree.
 */
const todayKey = new Date().toISOString().slice(0, 10);

const row = {
  k: "messages",
  day: todayKey,
  value: 22,
  chats_current: 86,
  chats_previous: 5,
  messages_current: 292,
  messages_previous: 30,
  usage_current: 271,
  usage_previous: 200,
  failures_current: 3,
  failures_previous: 0,
};

const state = { executes: 0 };

vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({
    execute: async () => {
      state.executes += 1;
      return [row];
    },
  }),
}));

const { getCommandCenter } = await import("@/lib/admin/command-center");

describe("command center reads", () => {
  it("answers the page in ten statements instead of seventeen", async () => {
    state.executes = 0;
    await getCommandCenter("super_admin");
    expect(state.executes).toBe(10);
  });

  it("splits one answer into five series and four windows by key", async () => {
    const data = await getCommandCenter("super_admin");

    const messages = data.kpis.find((kpi) => kpi.key === "messages");
    const chats = data.kpis.find((kpi) => kpi.key === "chats");
    const failures = data.kpis.find((kpi) => kpi.key === "failures");

    // The KPI and its own chart come from the same read now.
    expect(messages?.value).toBe(292);
    expect(messages?.series).toHaveLength(30);
    expect(messages?.series.at(-1)).toEqual({ day: todayKey, value: 22 });
    expect(chats?.value).toBe(86);
    expect(chats?.previous).toBe(5);
    expect(chats?.series).toHaveLength(30);
    expect(failures?.value).toBe(3);

    // Series keys that this answer did not carry are zero-filled days, not a missing chart.
    const usage = data.kpis.find((kpi) => kpi.key === "usage");
    expect(usage?.value).toBe(271);
    expect(usage?.series).toHaveLength(30);
    expect(usage?.series.every((point) => Number.isFinite(point.value))).toBe(
      true
    );
  });

  it("names the reason on every series when the single statement fails", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db/queries", () => ({
      adminDb: () => ({
        execute: async () => {
          throw new Error("read timed out after 7s");
        },
      }),
    }));

    const { getCommandCenter: failing } = await import(
      "@/lib/admin/command-center"
    );
    const data = await failing("super_admin");

    for (const key of [
      "chats",
      "messages",
      "usage",
      "failures",
      "executions",
    ]) {
      const kpi = data.kpis.find((entry) => entry.key === key);
      if (!kpi) {
        continue;
      }
      expect(kpi.state).toBe("unavailable");
      expect(kpi.reason).toContain("timed out");
      expect(kpi.series).toEqual([]);
    }
  });
});
