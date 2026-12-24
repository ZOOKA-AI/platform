import { afterEach, describe, expect, it, vi } from "vitest";
import {
  requestConnectorJson,
  runConnectionChecks,
} from "@/lib/integrations/client-request";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("connector panel request lifetime", () => {
  it("returns the real response status and body without changing the request method", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ state: "PERMISSION_DENIED" }, { status: 403 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    await expect(
      requestConnectorJson(
        "/api/integrations/test/probe",
        { method: "POST" },
        controller.signal
      )
    ).resolves.toMatchObject({
      ok: false,
      status: 403,
      body: { state: "PERMISSION_DENIED" },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/integrations/test/probe",
      expect.objectContaining({
        method: "POST",
        signal: expect.any(AbortSignal),
      })
    );
  });

  it("ends a hung network request and aborts its signal at the deadline", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url: string, _init?: RequestInit) =>
        new Promise<Response>(() => undefined)
    );
    vi.stubGlobal("fetch", fetchMock);
    const pending = requestConnectorJson(
      "/api/integrations/smart-connect",
      {},
      new AbortController().signal,
      100
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(101);
    await rejected;
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("keeps the deadline active while the response body is stalled", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: () => new Promise(() => undefined),
      }))
    );
    const pending = requestConnectorJson(
      "/api/integrations/test/probe",
      {},
      new AbortController().signal,
      100
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(101);
    await rejected;
  });

  it("cancels pending work when the panel leaves, without waiting for the provider", async () => {
    const fetchMock = vi.fn(
      (_url: string, _init?: RequestInit) =>
        new Promise<Response>(() => undefined)
    );
    vi.stubGlobal("fetch", fetchMock);
    const parent = new AbortController();
    const pending = requestConnectorJson(
      "/api/integrations/test/probe",
      {},
      parent.signal
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    parent.abort();
    await rejected;
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("does not start a request for an already closed panel", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const parent = new AbortController();
    parent.abort();
    await expect(
      requestConnectorJson("/api/integrations/test/probe", {}, parent.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caps concurrent checks at three and does not dispatch queued providers after unmount", async () => {
    const parent = new AbortController();
    const release: Array<() => void> = [];
    const check = vi.fn(
      (_provider: string, _signal: AbortSignal) =>
        new Promise<void>((resolve) => release.push(resolve))
    );
    const pending = runConnectionChecks(
      ["a", "b", "c", "d", "e"],
      check,
      parent.signal
    );
    expect(check.mock.calls.map((call) => call[0])).toEqual(["a", "b", "c"]);
    parent.abort();
    for (const resolve of release) {
      resolve();
    }
    await pending;
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("checks each queued provider once when the panel stays open", async () => {
    let active = 0;
    let maximum = 0;
    const visited: string[] = [];
    await runConnectionChecks(
      ["a", "b", "c", "d", "e"],
      async (provider) => {
        active += 1;
        maximum = Math.max(maximum, active);
        visited.push(provider);
        await Promise.resolve();
        active -= 1;
      },
      new AbortController().signal
    );
    expect(visited).toEqual(["a", "b", "c", "d", "e"]);
    expect(maximum).toBeLessThanOrEqual(3);
  });
});
