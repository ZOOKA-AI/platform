import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/queries", () => ({
  adminDb: () => {
    throw new Error("database must not be touched in this test");
  },
}));

import {
  createMemoryLimiter,
  createSharedRateLimiter,
  type RateLimitStore,
} from "@/lib/webhooks/rate-limit";
import {
  hasOnlyStatuses,
  readDeliveryStatuses,
} from "@/lib/webhooks/whatsapp-status";

function payload(value: Record<string, unknown>) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "2947118629014155", changes: [{ field: "messages", value }] }],
  });
}

describe("readDeliveryStatuses", () => {
  it("reads every known status in order", () => {
    const body = payload({
      statuses: [
        { id: "wamid.A", status: "sent", recipient_id: "971500000001" },
        { id: "wamid.B", status: "delivered", recipient_id: "971500000001" },
        { id: "wamid.C", status: "read", recipient_id: "971500000001" },
      ],
    });
    expect(readDeliveryStatuses(body)).toEqual([
      {
        messageId: "wamid.A",
        status: "sent",
        recipientId: "971500000001",
        errorCode: null,
        errorTitle: null,
      },
      {
        messageId: "wamid.B",
        status: "delivered",
        recipientId: "971500000001",
        errorCode: null,
        errorTitle: null,
      },
      {
        messageId: "wamid.C",
        status: "read",
        recipientId: "971500000001",
        errorCode: null,
        errorTitle: null,
      },
    ]);
  });

  it("keeps Meta's error code on a failed status", () => {
    const body = payload({
      statuses: [
        {
          id: "wamid.D",
          status: "failed",
          errors: [{ code: 131026, title: "Message undeliverable" }],
        },
      ],
    });
    const [event] = readDeliveryStatuses(body);
    expect(event.status).toBe("failed");
    expect(event.errorCode).toBe(131026);
    expect(event.errorTitle).toBe("Message undeliverable");
  });

  it("skips unknown statuses and malformed bodies instead of guessing", () => {
    const body = payload({
      statuses: [
        { id: "wamid.E", status: "deleted" },
        { status: "delivered" },
      ],
    });
    expect(readDeliveryStatuses(body)).toEqual([]);
    expect(readDeliveryStatuses("not json")).toEqual([]);
    expect(readDeliveryStatuses("{}")).toEqual([]);
  });
});

describe("hasOnlyStatuses", () => {
  it("is true for a status-only delivery and false when text arrives", () => {
    expect(
      hasOnlyStatuses(payload({ statuses: [{ id: "w", status: "sent" }] }))
    ).toBe(true);
    expect(
      hasOnlyStatuses(
        payload({
          messages: [{ id: "wamid.F", from: "971500000001", type: "text" }],
        })
      )
    ).toBe(false);
  });
});

describe("createSharedRateLimiter", () => {
  it("counts in the shared store so instances share one window", async () => {
    let count = 0;
    const store: RateLimitStore = {
      consume: async () => {
        count += 1;
        return count;
      },
    };
    const limited = createSharedRateLimiter({
      store,
      limit: 2,
      windowSeconds: 60,
      fallback: () => false,
      now: () => 1_000_000,
    });
    expect(await limited("1.2.3.4")).toBe(false);
    expect(await limited("1.2.3.4")).toBe(false);
    expect(await limited("1.2.3.4")).toBe(true);
  });

  it("degrades to the per-instance window when the store fails", async () => {
    const store: RateLimitStore = {
      consume: async () => {
        throw new Error("db down");
      },
    };
    const failures: unknown[] = [];
    const limited = createSharedRateLimiter({
      store,
      limit: 5,
      windowSeconds: 60,
      fallback: () => true,
      onSharedFailure: (error) => failures.push(error),
    });
    expect(await limited("1.2.3.4")).toBe(true);
    expect(failures).toHaveLength(1);
  });

  it("uses one bucket per window, not one per request", async () => {
    const buckets: number[] = [];
    const store: RateLimitStore = {
      consume: async (_key, bucket) => {
        buckets.push(bucket);
        return 1;
      },
    };
    let clock = 0;
    const limited = createSharedRateLimiter({
      store,
      limit: 10,
      windowSeconds: 60,
      fallback: () => false,
      now: () => clock,
    });
    await limited("k");
    clock = 59_999;
    await limited("k");
    clock = 60_000;
    await limited("k");
    expect(buckets).toEqual([0, 0, 1]);
  });
});

describe("createMemoryLimiter", () => {
  it("opens a fresh window after the interval", () => {
    let clock = 0;
    const limited = createMemoryLimiter({
      limit: 1,
      windowSeconds: 60,
      now: () => clock,
    });
    expect(limited("k")).toBe(false);
    expect(limited("k")).toBe(true);
    clock = 61_000;
    expect(limited("k")).toBe(false);
  });
});
