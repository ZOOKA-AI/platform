import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/queries", () => ({ adminDb: () => ({}) }));

import { envReadiness, missingRequiredEnv } from "@/lib/ops/env-readiness";
import {
  recordModelOutcome,
  resetOwnerAlertsForTest,
  sendOwnerAlert,
} from "@/lib/ops/owner-alerts";

describe("owner alerts", () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  beforeEach(() => {
    resetOwnerAlertsForTest();
    errors.mockClear();
    delete process.env.ALERT_WEBHOOK_URL;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("logs without a webhook and throttles repeats", async () => {
    expect(await sendOwnerAlert("k", { event: "e" }, "t", 1000, 0)).toBe(
      "logged"
    );
    expect(await sendOwnerAlert("k", { event: "e" }, "t", 1000, 500)).toBe(
      "throttled"
    );
    expect(await sendOwnerAlert("k", { event: "e" }, "t", 1000, 1500)).toBe(
      "logged"
    );
  });

  it("posts to the webhook when it is set", async () => {
    process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendOwnerAlert("k2", { event: "e" }, "t", 1000, 0)).toBe(
      "sent"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("alerts once a model fails 5 of its last requests in an hour", () => {
    const t = 1_000_000;
    for (let i = 0; i < 4; i += 1) {
      recordModelOutcome("m", false, t + i);
    }
    expect(errors).not.toHaveBeenCalledWith(
      "model_failure_rate_high",
      expect.anything()
    );
    recordModelOutcome("m", false, t + 5);
    expect(errors).toHaveBeenCalledWith(
      "model_failure_rate_high",
      expect.objectContaining({ model: "m", failures: 5 })
    );
  });

  it("stays quiet while most requests succeed", () => {
    const t = 2_000_000;
    for (let i = 0; i < 20; i += 1) {
      recordModelOutcome("n", true, t + i);
    }
    for (let i = 0; i < 5; i += 1) {
      recordModelOutcome("n", false, t + 30 + i);
    }
    expect(errors).not.toHaveBeenCalledWith(
      "model_failure_rate_high",
      expect.anything()
    );
  });
});

describe("env readiness", () => {
  it("reports names only and flags missing required settings", () => {
    const checks = envReadiness({
      DATABASE_URL: "postgres://secret",
      TAVILY_API_KEY: " ",
    });
    expect(checks.find((c) => c.name === "DATABASE_URL")?.present).toBe(true);
    expect(checks.find((c) => c.name === "TAVILY_API_KEY")?.present).toBe(
      false
    );
    expect(JSON.stringify(checks)).not.toContain("secret");
    expect(missingRequiredEnv({ DATABASE_URL: "x" })).toEqual([
      "POSTGRES_URL",
      "AUTH_SECRET",
    ]);
  });
});
