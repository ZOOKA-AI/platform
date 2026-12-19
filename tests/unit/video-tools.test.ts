import { requireTestMethod } from "./require-test-fixture";

// DB boundaries are exercised with a real database in streamed-provider-phases.test.ts.
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_: unknown, work: () => unknown) => work(),
}));

import { asSchema, simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ paid: true, cap: 0.5, monthly: 0.5 }));

vi.mock("@/lib/studio/paid-switch", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    paidGenerationEnabled: () => state.paid,
    spendCapUsd: () => state.cap,
    videoMonthlyCapUsd: () => state.monthly,
  };
});

const fal = vi.hoisted(() => ({
  submitFal: vi.fn(),
  falStatus: vi.fn(),
  falResult: vi.fn(),
  falCancel: vi.fn(),
}));
vi.mock("@/lib/studio/gateway/fal", () => ({
  FAL_QUEUE_BASE: "https://queue.fal.run",
  isFalConfigured: (env: Record<string, string | undefined> = process.env) =>
    Boolean(env.FAL_KEY?.trim()),
  submitFal: fal.submitFal,
  falStatus: fal.falStatus,
  falResult: fal.falResult,
  falCancel: fal.falCancel,
}));

const db = vi.hoisted(() => ({
  reserveVideoJob: vi.fn(),
  attachVideoJobReceipt: vi.fn(),
  getVideoJobState: vi.fn(),
  settleVideoJob: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => db);

import {
  CANCELLED_ERROR,
  cancelMediaJobForAgent,
  classifyProviderFailure,
  createGenerateVideo,
  generateVideoForAgent,
  mapJobState,
  readMediaJobForAgent,
} from "@/lib/ai/tools/generate-video";
import {
  estimateVideoCost,
  extractVideoUrl,
  parseReceipt,
  videoModelFor,
  videoPricePerSecond,
  videoProviderReadiness,
} from "@/lib/media/video-provider";

const receipt = {
  requestId: "req-1",
  statusUrl: "https://queue.fal.run/requests/req-1/status",
  responseUrl: "https://queue.fal.run/requests/req-1",
  cancelUrl: "https://queue.fal.run/requests/req-1/cancel",
  queuePosition: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  state.paid = true;
  state.cap = 0.5;
  state.monthly = 0.5;
  vi.unstubAllEnvs();
  db.reserveVideoJob.mockResolvedValue({ id: "job-1", spentUsd: 0 });
  db.attachVideoJobReceipt.mockResolvedValue("job-1");
  db.settleVideoJob.mockResolvedValue("job-1");
});

describe("job state mapping", () => {
  it("maps stored statuses to the states the agent may report", () => {
    expect(mapJobState("queued")).toBe("QUEUED");
    expect(mapJobState("running")).toBe("PROCESSING");
    expect(mapJobState("succeeded")).toBe("COMPLETED");
    expect(mapJobState("failed", null)).toBe("FAILED");
    expect(mapJobState("failed", CANCELLED_ERROR)).toBe("CANCELLED");
  });
});

describe("video pricing and models", () => {
  it("prices the default 768P model at the standard rate effective November 16", () => {
    expect(estimateVideoCost(5, {})).toBe(0.2);
    expect(estimateVideoCost(8, {})).toBe(0.32);
    expect(estimateVideoCost(10, {})).toBe(0.4);
    expect(estimateVideoCost(0, {})).toBe(0);
    expect(
      estimateVideoCost(2, { FAL_VIDEO_PRICE_PER_SECOND: "0.0000245" })
    ).toBe(0.0001);
  });

  it("lets the owner override model and price without a deploy of code", () => {
    expect(videoModelFor("text", {})).toBe(
      "minimax/h3-max-turbo/text-to-video"
    );
    expect(videoModelFor("image", {})).toBe(
      "minimax/h3-max-turbo/image-to-video"
    );
    expect(videoModelFor("text", { FAL_VIDEO_MODEL: "x/y" })).toBe("x/y");
    expect(estimateVideoCost(5, { FAL_VIDEO_PRICE_PER_SECOND: "0.1" })).toBe(
      0.5
    );
  });

  it.each(["", "0", "-1", "invalid", "NaN", "Infinity"])(
    "uses the standard rate when price override %j is invalid",
    (value) => {
      expect(videoPricePerSecond({ FAL_VIDEO_PRICE_PER_SECOND: value })).toBe(
        0.04
      );
    }
  );

  it("reads a video url from the shapes fal returns", () => {
    expect(extractVideoUrl({ video: { url: "https://x/v.mp4" } })).toBe(
      "https://x/v.mp4"
    );
    expect(extractVideoUrl({ videos: [{ url: "https://y/v.mp4" }] })).toBe(
      "https://y/v.mp4"
    );
    expect(extractVideoUrl({ nothing: true })).toBeNull();
  });

  it("round-trips a stored receipt and rejects junk", () => {
    expect(parseReceipt(JSON.stringify(receipt))?.requestId).toBe("req-1");
    expect(parseReceipt("not json")).toBeNull();
    expect(parseReceipt(JSON.stringify({ requestId: "only" }))).toBeNull();
  });
});

describe("generateVideo tool input", () => {
  it.each([1219, 50_000])(
    "preserves a supported %i-character prompt",
    async (length) => {
      const prompt = "  A quiet coastal scene.\nلقطة واسعة، دون نص.  ".padEnd(
        length,
        "x"
      );
      const input = { prompt, seconds: 8, mode: "text" as const };
      const schema = asSchema(
        createGenerateVideo({ organizationId: "org-a", userId: "user-a" })
          .inputSchema
      );

      const parsed = await requireTestMethod(schema, "validate")(input);

      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.value).toEqual(input);
      }
    }
  );

  it("rejects a prompt beyond the documented 50,000-character bound", async () => {
    const schema = asSchema(
      createGenerateVideo({ organizationId: "org-a", userId: "user-a" })
        .inputSchema
    );
    const parsed = await requireTestMethod(
      schema,
      "validate"
    )({
      prompt: "x".repeat(50_001),
      seconds: 8,
      mode: "text",
    });

    expect(parsed.success).toBe(false);
    expect(db.reserveVideoJob).not.toHaveBeenCalled();
    expect(fal.submitFal).not.toHaveBeenCalled();
  });

  it("dispatches the reported 1,219-character input through the SDK without losing prompt content", async () => {
    vi.stubEnv("FAL_KEY", "test-key");
    fal.submitFal.mockResolvedValue(receipt);
    const prompt = "  A cinematic coastal scene.\nلقطة واسعة.  ".padEnd(
      1219,
      "x"
    );
    const input = { prompt, seconds: 8, mode: "text" as const };
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call",
              toolName: "generateVideo",
              toolCallId: "video-1",
              input: JSON.stringify(input),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });
    const result = streamText({
      model,
      prompt: "Generate the requested video.",
      tools: {
        generateVideo: createGenerateVideo({
          organizationId: "org-a",
          userId: "user-a",
        }),
      },
      maxRetries: 0,
    });
    await result.consumeStream();

    expect(await result.toolResults).toMatchObject([
      {
        toolName: "generateVideo",
        output: { state: "QUEUED", estimatedCostUsd: 0.32 },
      },
    ]);
    expect(db.reserveVideoJob).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt,
        estimatedCostUsd: 0.32,
      })
    );
    expect(fal.submitFal).toHaveBeenCalledWith(
      "minimax/h3-max-turbo/text-to-video",
      {
        prompt,
        duration: 8,
        resolution: "768P",
        prompt_expansion_mode: "balanced",
      }
    );
    expect(fal.submitFal).toHaveBeenCalledTimes(1);
  });
});

describe("provider readiness", () => {
  it("is NOT_CONFIGURED without a key and names the variable", () => {
    const readiness = videoProviderReadiness({});
    expect(readiness.ready).toBe(false);
    expect(readiness.missingEnv).toEqual(["FAL_KEY"]);
  });

  it("is ready when the key exists, without claiming the key is proven", () => {
    const readiness = videoProviderReadiness({ FAL_KEY: "k" });
    expect(readiness.ready).toBe(true);
    expect(readiness.detail).toContain("proves the key");
  });
});

describe("generateVideoForAgent gates", () => {
  it("queues nothing when no provider is configured", async () => {
    vi.stubEnv("FAL_KEY", "");
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
    });
    expect(result.state).toBe("NOT_CONFIGURED");
    expect(fal.submitFal).not.toHaveBeenCalled();
    expect(db.reserveVideoJob).not.toHaveBeenCalled();
  });

  it("queues nothing when paid generation is off", async () => {
    vi.stubEnv("FAL_KEY", "k");
    state.paid = false;
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
    });
    expect(result.state).toBe("BLOCKED");
    expect(fal.submitFal).not.toHaveBeenCalled();
    expect(db.reserveVideoJob).not.toHaveBeenCalled();
  });

  it("queues nothing when the estimate is above the workspace cap", async () => {
    vi.stubEnv("FAL_KEY", "k");
    state.cap = 0.01;
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
      seconds: 10,
    });
    expect(result.state).toBe("BLOCKED");
    expect(result).toMatchObject({
      reason: "spend_cap",
      estimatedCostUsd: 0.4,
    });
    expect(fal.submitFal).not.toHaveBeenCalled();
  });

  it("blocks a clip whose standard-rate quote exceeds a cap the stale price would pass", async () => {
    vi.stubEnv("FAL_KEY", "test-key");
    state.cap = 0.25;
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a coastal scene",
      seconds: 8,
    });

    expect(result).toMatchObject({
      state: "BLOCKED",
      reason: "spend_cap",
      estimatedCostUsd: 0.32,
    });
    expect(db.reserveVideoJob).not.toHaveBeenCalled();
    expect(fal.submitFal).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "bad", "NaN", "Infinity", "", "   "])(
    "refuses monthly limit %j before reservation or provider submission",
    async (value) => {
      vi.stubEnv("FAL_KEY", "k");
      const actual = await vi.importActual<
        typeof import("@/lib/studio/paid-switch")
      >("@/lib/studio/paid-switch");
      state.monthly = actual.videoMonthlyCapUsd({
        VIDEO_WORKSPACE_MONTHLY_CAP_USD: value,
      });
      const result = await generateVideoForAgent({
        organizationId: "org-a",
        userId: "user-a",
        prompt: "a villa",
      });
      expect(result).toMatchObject({
        state: "BLOCKED",
        reason: "monthly_cap",
        capUsd: 0,
      });
      expect(db.reserveVideoJob).not.toHaveBeenCalled();
      expect(fal.submitFal).not.toHaveBeenCalled();
    }
  );

  it.each(["0", "-1", "bad", "NaN", "Infinity", "", "   "])(
    "refuses per-job limit %j before reservation or provider submission",
    async (value) => {
      vi.stubEnv("FAL_KEY", "k");
      const actual = await vi.importActual<
        typeof import("@/lib/studio/paid-switch")
      >("@/lib/studio/paid-switch");
      state.cap = actual.spendCapUsd({ RUNCOMFY_MAX_SPEND_USD: value });
      const result = await generateVideoForAgent({
        organizationId: "org-a",
        userId: "user-a",
        prompt: "a villa",
      });
      expect(result).toMatchObject({
        state: "BLOCKED",
        reason: "spend_cap",
        capUsd: 0,
      });
      expect(db.reserveVideoJob).not.toHaveBeenCalled();
      expect(fal.submitFal).not.toHaveBeenCalled();
    }
  );

  it("submits, stores the receipt and reports QUEUED not COMPLETED", async () => {
    vi.stubEnv("FAL_KEY", "k");
    fal.submitFal.mockResolvedValue(receipt);
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
      seconds: 5,
    });
    expect(fal.submitFal).toHaveBeenCalledTimes(1);
    expect(db.reserveVideoJob).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-a",
        provider: "fal",
        estimatedCostUsd: 0.2,
        model: "minimax/h3-max-turbo/text-to-video",
        monthlyCapUsd: 0.5,
      })
    );
    expect(db.attachVideoJobReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "job-1",
        organizationId: "org-a",
        providerRef: JSON.stringify(receipt),
      })
    );
    expect(result.state).toBe("QUEUED");
    expect(result).toMatchObject({ jobId: "job-1", requestId: "req-1" });
  });

  it("reports a provider rejection as FAILED and closes the reserved job at zero cost", async () => {
    vi.stubEnv("FAL_KEY", "k");
    fal.submitFal.mockRejectedValue(new Error("401 unauthorized: invalid key"));
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
    });
    // #326 classifies an invalid key as BLOCKED; the reserved job is still closed at zero cost.
    expect(result.state).toBe("BLOCKED");
    expect(db.attachVideoJobReceipt).not.toHaveBeenCalled();
    expect(db.settleVideoJob).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "job-1",
        organizationId: "org-a",
        status: "failed",
        costUsd: 0,
      })
    );
  });

  it.each([
    ["provider_balance", "402 exhausted balance"],
    ["provider_auth", "401 invalid key"],
    ["provider_rejected", "400 refused ?token=abc Authorization: ******"],
  ])("stores a safe %s diagnostic", async (code, message) => {
    vi.stubEnv("FAL_KEY", "k");
    fal.submitFal.mockRejectedValue(new Error(message));
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "private prompt",
    });
    expect(result).toMatchObject({ jobId: "job-1" });
    const saved = db.settleVideoJob.mock.calls[0][0];
    expect(JSON.parse(saved.error)).toMatchObject({ code });
    expect(saved.error).not.toMatch(/token|Bearer|private prompt/);
    expect(JSON.parse(saved.error).detail.length).toBeLessThanOrEqual(300);
  });

  it.each([
    ["timeout", { code: "timeout", status: null }],
    ["provider_auth", { code: "unauthorized", status: 403 }],
    ["provider_balance", { code: "invalid_request", status: 402 }],
  ])("uses the structured provider error for %s", async (code, fields) => {
    vi.stubEnv("FAL_KEY", "k");
    fal.submitFal.mockRejectedValue(
      Object.assign(new Error("provider failure"), fields)
    );
    await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "private",
    });
    expect(JSON.parse(db.settleVideoJob.mock.calls[0][0].error).code).toBe(
      code
    );
  });

  it("blocks when the workspace monthly budget would be exceeded, before any provider call", async () => {
    vi.stubEnv("FAL_KEY", "k");
    db.reserveVideoJob.mockResolvedValue({ id: null, spentUsd: 0.45 });
    const result = await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
      seconds: 5,
    });
    expect(result).toMatchObject({
      state: "BLOCKED",
      reason: "monthly_cap",
      spentUsd: 0.45,
      capUsd: 0.5,
    });
    expect(fal.submitFal).not.toHaveBeenCalled();
  });

  it("reserves the job before calling the provider", async () => {
    vi.stubEnv("FAL_KEY", "k");
    const order: string[] = [];
    db.reserveVideoJob.mockImplementation(async () => {
      order.push("reserve");
      return { id: "job-1", spentUsd: 0 };
    });
    fal.submitFal.mockImplementation(async () => {
      order.push("submit");
      return receipt;
    });
    await generateVideoForAgent({
      organizationId: "org-a",
      userId: "user-a",
      prompt: "a villa",
    });
    expect(order).toEqual(["reserve", "submit"]);
  });
});

describe("status and cancellation", () => {
  it("returns an allowlisted diagnostic for the owning workspace", async () => {
    db.getVideoJobState.mockResolvedValue({
      id: "job-1",
      status: "failed",
      assetUrl: null,
      error: '{"code":"ffmpeg_failed","detail":"ignored"}',
      provider: null,
      providerRef: null,
      model: null,
      costUsd: null,
    });
    const result = await readMediaJobForAgent({
      organizationId: "org-a",
      userId: "user-a",
      jobId: "job-1",
    });
    expect(result).toMatchObject({
      state: "FAILED",
      diagnostic: {
        code: "ffmpeg_failed",
        detail: "The media encoder failed.",
      },
    });
    expect(db.getVideoJobState).toHaveBeenCalledWith("job-1", "org-a");
  });
  it("refuses a job that belongs to another workspace", async () => {
    db.getVideoJobState.mockResolvedValue(null);
    const result = await readMediaJobForAgent({
      organizationId: "org-b",
      userId: "user-b",
      jobId: "job-9",
    });
    expect(result.state).toBe("NOT_FOUND");
    expect(db.getVideoJobState).toHaveBeenCalledWith("job-9", "org-b");
  });

  it("completes a job only when the provider returns a url, and stores it", async () => {
    db.getVideoJobState.mockResolvedValue({
      id: "job-1",
      status: "running",
      assetUrl: null,
      error: null,
      provider: "fal",
      providerRef: JSON.stringify(receipt),
      model: "minimax/h3-max-turbo/text-to-video",
      costUsd: null,
    });
    fal.falStatus.mockResolvedValue({
      requestId: "req-1",
      status: "COMPLETED",
      queuePosition: null,
    });
    fal.falResult.mockResolvedValue({
      video: { url: "https://cdn.fal/v.mp4" },
    });
    const result = await readMediaJobForAgent({
      organizationId: "org-a",
      userId: "user-a",
      jobId: "job-1",
    });
    expect(result).toMatchObject({
      state: "COMPLETED",
      assetUrl: "https://cdn.fal/v.mp4",
    });
    expect(db.settleVideoJob).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "succeeded",
        assetUrl: "https://cdn.fal/v.mp4",
      })
    );
  });

  it("keeps the stored state when a poll fails instead of faking progress", async () => {
    db.getVideoJobState.mockResolvedValue({
      id: "job-1",
      status: "queued",
      assetUrl: null,
      error: null,
      provider: "fal",
      providerRef: JSON.stringify(receipt),
      model: null,
      costUsd: null,
    });
    fal.falStatus.mockRejectedValue(new Error("network down"));
    const result = await readMediaJobForAgent({
      organizationId: "org-a",
      userId: "user-a",
      jobId: "job-1",
    });
    expect(result.state).toBe("QUEUED");
    expect(db.settleVideoJob).not.toHaveBeenCalled();
  });

  it("cancels a running job, asks the provider and records the reason", async () => {
    db.getVideoJobState.mockResolvedValue({
      id: "job-1",
      status: "running",
      assetUrl: null,
      error: null,
      provider: "fal",
      providerRef: JSON.stringify(receipt),
      model: null,
      costUsd: null,
    });
    fal.falCancel.mockResolvedValue({ cancelled: true });
    const result = await cancelMediaJobForAgent({
      organizationId: "org-a",
      userId: "user-a",
      jobId: "job-1",
    });
    expect(fal.falCancel).toHaveBeenCalledTimes(1);
    expect(db.settleVideoJob).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error: CANCELLED_ERROR })
    );
    expect(result).toMatchObject({
      state: "CANCELLED",
      cancelled: true,
      providerCancelled: true,
    });
  });

  it("does not touch the provider for a job that already finished", async () => {
    db.getVideoJobState.mockResolvedValue({
      id: "job-1",
      status: "succeeded",
      assetUrl: "https://cdn.fal/v.mp4",
      error: null,
      provider: "fal",
      providerRef: JSON.stringify(receipt),
      model: null,
      costUsd: null,
    });
    const result = await cancelMediaJobForAgent({
      organizationId: "org-a",
      userId: "user-a",
      jobId: "job-1",
    });
    expect(fal.falCancel).not.toHaveBeenCalled();
    expect(result).toMatchObject({ state: "COMPLETED", cancelled: false });
  });
});

describe("classifyProviderFailure", () => {
  it("treats an exhausted provider balance as BLOCKED, not a bad prompt", () => {
    const out = classifyProviderFailure(
      new Error(
        '403 {"detail":"User is locked. Reason: Exhausted balance. Top up your balance"}'
      )
    );
    expect(out.state).toBe("BLOCKED");
    if (out.state !== "BLOCKED") {
      throw new Error("expected BLOCKED");
    }
    expect(out.reason).toBe("provider_balance");
    expect(out.error).toMatch(/no credit/i);
    expect(out.error).toMatch(/nothing was charged/i);
  });

  it("treats a rejected credential as BLOCKED", () => {
    const out = classifyProviderFailure(new Error("401 invalid key"));
    expect(out.state).toBe("BLOCKED");
    if (out.state !== "BLOCKED") {
      throw new Error("expected BLOCKED");
    }
    expect(out.reason).toBe("provider_auth");
  });

  it("keeps a genuine provider error as FAILED", () => {
    const out = classifyProviderFailure(new Error("model not found"));
    expect(out.state).toBe("FAILED");
    expect(out.error).toContain("model not found");
  });
});

describe("monthly video budget setting", () => {
  it("defaults only when unset and closes explicit invalid or zero limits", async () => {
    const actual = await vi.importActual<
      typeof import("@/lib/studio/paid-switch")
    >("@/lib/studio/paid-switch");
    expect(actual.videoMonthlyCapUsd({})).toBe(actual.DEFAULT_SPEND_CAP_USD);
    expect(
      actual.videoMonthlyCapUsd({ VIDEO_WORKSPACE_MONTHLY_CAP_USD: "5" })
    ).toBe(5);
    expect(
      actual.videoMonthlyCapUsd({ VIDEO_WORKSPACE_MONTHLY_CAP_USD: "-1" })
    ).toBe(0);
    expect(
      actual.videoMonthlyCapUsd({ VIDEO_WORKSPACE_MONTHLY_CAP_USD: "abc" })
    ).toBe(0);
    expect(
      actual.videoMonthlyCapUsd({ VIDEO_WORKSPACE_MONTHLY_CAP_USD: "0" })
    ).toBe(0);
  });
});
