import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/models/availability/route";
import { gatewayCreditProbe } from "@/lib/ai/providers";
import {
  refreshGatewayCredit,
  resetGatewayCredit,
} from "@/lib/ai/routing/gateway-credit";
import {
  createTurnModelHealth,
  isCircuitOpen,
  recordModelAccessDenied,
  recordModelSuccess,
  resetModelHealth,
} from "@/lib/ai/routing/health";

vi.mock("@/lib/ai/providers", () => ({
  GATEWAY_FALLBACK_MODEL: "openai/gpt-4.1-mini",
  gatewayCreditProbe: vi.fn(() => null),
}));

const model = "groq/gpt-oss-20b";
const error = Object.assign(new Error("sensitive provider response"), {
  name: "AI_InvalidResponseDataError",
});

async function snapshot() {
  const response = await GET(
    new NextRequest("https://example.invalid/api/models/availability?health=1")
  );
  return response.json();
}

describe("per-turn model health in the picker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetModelHealth();
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetModelHealth();
    resetGatewayCredit();
  });

  it("keeps unverified models unavailable without suggesting a top-up", async () => {
    await refreshGatewayCredit(async () => undefined);
    vi.mocked(gatewayCreditProbe).mockReturnValueOnce(async () => undefined);
    const response = await GET(
      new NextRequest("https://example.invalid/api/models/availability")
    );
    const body = await response.json();
    for (const id of [
      "openai/gpt-6-luna",
      "openai/gpt-6.1-terra",
      "openai/gpt-6.2-sol",
    ]) {
      expect(body.unavailable).toContain(id);
      expect(body.needsCredit).not.toContain(id);
    }
  });

  it("does not submit a provider probe on a normal catalog read", async () => {
    const probe = vi.fn(async () => undefined);
    vi.mocked(gatewayCreditProbe).mockReturnValueOnce(probe);
    const response = await GET(
      new NextRequest("https://example.invalid/api/models/availability")
    );
    const body = await response.json();
    expect(probe).not.toHaveBeenCalled();
    expect(body.unavailable).toContain("anthropic/claude-haiku-5.5");
    expect(body.needsCredit).toContain("anthropic/claude-haiku-5.5");
  });

  it("uses cached execution evidence without submitting another provider probe", async () => {
    await refreshGatewayCredit(async () => undefined);
    const probe = vi.fn(async () => undefined);
    vi.mocked(gatewayCreditProbe).mockReturnValueOnce(probe);
    const response = await GET(
      new NextRequest("https://example.invalid/api/models/availability")
    );
    const body = await response.json();
    expect(probe).not.toHaveBeenCalled();
    expect(body.needsCredit).not.toContain("anthropic/claude-haiku-5.5");
    expect(body.unavailable).toContain("openai/gpt-6-luna");
  });

  it("closes credit models when cached evidence expires without probing", async () => {
    await refreshGatewayCredit(async () => undefined);
    vi.advanceTimersByTime(30 * 60_000 + 1);
    const probe = vi.fn(async () => undefined);
    vi.mocked(gatewayCreditProbe).mockReturnValueOnce(probe);
    const response = await GET(
      new NextRequest("https://example.invalid/api/models/availability")
    );
    const body = await response.json();
    expect(probe).not.toHaveBeenCalled();
    expect(body.unavailable).toContain("anthropic/claude-haiku-5.5");
    expect(body.needsCredit).toContain("anthropic/claude-haiku-5.5");
  });

  it("refreshes only circuit state without probing the gateway or caching the snapshot", async () => {
    const response = await GET(
      new NextRequest(
        "https://example.invalid/api/models/availability?health=1"
      )
    );
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(gatewayCreditProbe).not.toHaveBeenCalled();
  });

  it("counts repeated callbacks once, pauses on a second turn, then recovers", async () => {
    const first = createTurnModelHealth(model);
    first.streamError(error);
    first.streamError(error);
    first.fallback();
    expect(await snapshot()).toEqual({ accessDenied: [], coolingDown: [] });
    createTurnModelHealth(model).streamError(error);
    expect(await snapshot()).toEqual({
      accessDenied: [],
      coolingDown: [model],
    });
    vi.advanceTimersByTime(5 * 60_000);
    expect(await snapshot()).toEqual({ accessDenied: [], coolingDown: [] });
  });

  it("ignores unrelated errors and resets the catalog id on success", () => {
    createTurnModelHealth(model).streamError(new Error("failed tool"));
    createTurnModelHealth(model).streamError(
      new DOMException("cancel", "AbortError")
    );
    createTurnModelHealth(model).streamError(error);
    expect(isCircuitOpen(model)).toBe(false);
    recordModelSuccess(model);
    createTurnModelHealth(model).streamError(error);
    expect(isCircuitOpen(model)).toBe(false);
  });

  it("reports only catalog ids and keeps explicit denials separate from a temporary failure", async () => {
    recordModelAccessDenied("secret-internal-id");
    recordModelAccessDenied(model);
    expect(await snapshot()).toEqual({
      accessDenied: [model],
      coolingDown: [],
    });
    const response = await GET(
      new NextRequest("https://example.invalid/api/models/availability")
    );
    const body = await response.json();
    expect(body.accessDenied).toEqual([model]);
    expect(body.needsCredit).not.toContain(model);
    expect(body.unavailable).toContain("anthropic/claude-haiku-5.5");
  });
});
