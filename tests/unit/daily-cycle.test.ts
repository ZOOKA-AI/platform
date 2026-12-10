import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  dubaiDate,
  renderSpec,
  scoreCandidates,
} from "@/lib/evolution/daily-cycle";

const now = new Date("2026-12-04T10:00:00Z");

describe("daily evolution cycle core", () => {
  it("uses the Asia/Dubai calendar day", () => {
    expect(dubaiDate(new Date("2026-12-03T20:30:00Z"))).toBe("2026-12-04");
    expect(dubaiDate(new Date("2026-12-03T19:59:59Z"))).toBe("2026-12-03");
  });

  it("prefers frequent recent failures and penalises money, credentials and deletion", () => {
    const ranked = scoreCandidates(
      [
        {
          tool: "studio_video_render",
          error: "timeout",
          occurrences: 9,
          lastSeen: now,
          sampleTaskIds: ["t1"],
        },
        {
          tool: "billing_sync",
          error: "stripe_token",
          occurrences: 9,
          lastSeen: now,
          sampleTaskIds: ["t2"],
        },
      ],
      [],
      now
    );
    expect(ranked[0].key).toBe("repair:studio_video_render:timeout");
    expect(
      ranked.find((c) => c.key.includes("billing"))?.score ?? 0
    ).toBeLessThan(ranked[0].score);
  });

  it("returns nothing when no candidate reaches the floor, and the spec says so", () => {
    const old = new Date(now.getTime() - 30 * 86_400_000);
    expect(
      scoreCandidates(
        [
          {
            tool: "x",
            error: "secret_leak",
            occurrences: 1,
            lastSeen: old,
            sampleTaskIds: [],
          },
        ],
        [],
        now
      )
    ).toEqual([]);
    const spec = renderSpec({
      date: "2026-12-04",
      candidate: null,
      considered: 1,
      agentId: "a",
    });
    expect(spec).toContain("No candidate reached the value floor");
    expect(spec).toContain("0 USD");
  });

  it("never claims stages 4–5 as done", () => {
    const [candidate] = scoreCandidates(
      [
        {
          tool: "t",
          error: "e",
          occurrences: 5,
          lastSeen: now,
          sampleTaskIds: ["a"],
        },
      ],
      [],
      now
    );
    const spec = renderSpec({
      date: "2026-12-04",
      candidate,
      considered: 1,
      agentId: "a",
    });
    expect(spec).toContain("NOT READY");
    expect(spec).toContain("Acceptance tests");
  });
});

describe("daily evolution enrolment", () => {
  it("accepts only UUIDs from the owner-controlled list, deduplicated", async () => {
    const { evolutionWorkspaces } = await import("@/lib/evolution/daily-cycle");
    const id = "079de964-8d13-4b42-a1e4-c87eac13789a";
    expect(
      evolutionWorkspaces(` ${id.toUpperCase()},${id}, not-a-uuid,`)
    ).toEqual([id]);
    expect(evolutionWorkspaces(undefined)).toEqual([]);
  });
});
