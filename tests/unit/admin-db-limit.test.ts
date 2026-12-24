import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { limited, MAX_CONCURRENT_ADMIN_READS, adminReadsInFlight } =
  await import("@/lib/admin/db-limit");

/**
 * The cap exists because a cold /admin used to hand the pooler thirty reads at once and the ones past
 * six seconds were failed by the watchdog. These cases hold the ceiling and prove a rejected read
 * still releases its slot.
 */
describe("admin read ceiling", () => {
  it("never runs more than the cap at the same time", async () => {
    let inFlight = 0;
    let peak = 0;

    const read = () =>
      limited(async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return true;
      });

    await Promise.all(Array.from({ length: 20 }, read));

    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT_ADMIN_READS);
    expect(peak).toBeGreaterThan(1);
    expect(adminReadsInFlight()).toBe(0);
  });

  it("releases the slot when a read throws, so one failure cannot block the page", async () => {
    await expect(
      limited(async () => {
        throw new Error("stuck");
      })
    ).rejects.toThrow("stuck");

    expect(adminReadsInFlight()).toBe(0);

    const answer = await limited(async () => "ok");
    expect(answer).toBe("ok");
  });
});
