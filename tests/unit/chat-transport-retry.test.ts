import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatbotError } from "@/lib/errors";
import { fetchWithErrorHandlers } from "@/lib/utils";

const fetchMock = vi.fn<typeof fetch>();
const url = "https://example.invalid/api/chat";

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function observe(pending: Promise<Response>) {
  const result = pending.then(
    (response) => response.text(),
    (error: unknown) => error
  );
  await vi.advanceTimersByTimeAsync(2000);
  return result;
}

describe("chat transport retry safety", () => {
  it.each(["POST", "PATCH", "PUT", "DELETE"])(
    "does not replay an accepted %s when its response is lost",
    async (method) => {
      const lostResponse = new TypeError(
        "Response lost after server acceptance"
      );
      let serverAcceptances = 0;
      fetchMock.mockImplementation(() => {
        serverAcceptances += 1;
        return serverAcceptances === 1
          ? Promise.reject(lostResponse)
          : Promise.resolve(new Response("duplicate work"));
      });

      const result = await observe(
        fetchWithErrorHandlers(url, {
          method,
          body: JSON.stringify({ messageId: "same-submission" }),
        })
      );

      expect(result).toBe(lostResponse);
      expect(serverAcceptances).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    { requestMethod: "POST", initMethod: undefined },
    { requestMethod: "GET", initMethod: "post" },
  ])(
    "does not replay Request($requestMethod) with init method $initMethod",
    async ({ requestMethod, initMethod }) => {
      const lostResponse = new TypeError("Response lost");
      fetchMock
        .mockRejectedValueOnce(lostResponse)
        .mockResolvedValue(new Response("duplicate work"));

      const result = await observe(
        fetchWithErrorHandlers(new Request(url, { method: requestMethod }), {
          method: initMethod,
        })
      );

      expect(result).toBe(lostResponse);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("sends the original body only once for a Request from another constructor", async () => {
    const NativeRequest = Request;
    const input = new NativeRequest(url, {
      method: "POST",
      body: "one chat message",
    });
    vi.stubGlobal("Request", class extends NativeRequest {});
    expect(input).not.toBeInstanceOf(Request);
    const accepted: string[] = [];
    const lostResponse = new TypeError("Response lost after acceptance");
    fetchMock.mockImplementation(async (source, init) => {
      accepted.push(await new NativeRequest(source, init).text());
      throw lostResponse;
    });

    expect(await observe(fetchWithErrorHandlers(input))).toBe(lostResponse);
    expect(accepted).toEqual(["one chat message"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("inherits cancellation from a Request from another constructor", async () => {
    const reason = new DOMException("Stopped", "AbortError");
    const input = new Request(url, {
      method: "POST",
      body: "still readable",
      signal: AbortSignal.abort(reason),
    });
    vi.stubGlobal("Request", class extends Request {});
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(fetchWithErrorHandlers(input)).rejects.toBe(reason);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await input.text()).toBe("still readable");
  });

  it("passes a URL and its referrer options to Fetch together", async () => {
    const input = new URL(url);
    const init = {
      referrer: "https://example.invalid/chat",
      referrerPolicy: "origin",
    } as const;
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await fetchWithErrorHandlers(input, init);
    expect(fetchMock).toHaveBeenCalledWith(
      input,
      expect.objectContaining(init)
    );
  });

  it.each([
    { requestMethod: undefined, initMethod: undefined },
    { requestMethod: "HEAD", initMethod: undefined },
    { requestMethod: "POST", initMethod: "get" },
  ])(
    "retries a safe read using the effective method (Request $requestMethod, init $initMethod)",
    async ({ requestMethod, initMethod }) => {
      fetchMock
        .mockRejectedValueOnce(new TypeError("Temporary network failure"))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      const pending = fetchWithErrorHandlers(
        requestMethod ? new Request(url, { method: requestMethod }) : url,
        { method: initMethod }
      );
      await vi.advanceTimersByTimeAsync(500);
      expect((await pending).status).toBe(204);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("retains the three-attempt limit and final error for failed GET reads", async () => {
    const error = new TypeError("Network unavailable");
    fetchMock.mockRejectedValue(error);

    expect(await observe(fetchWithErrorHandlers(url))).toBe(error);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["init", "request"] as const)(
    "honors a pre-aborted signal inherited from %s without fetching",
    async (source) => {
      const controller = new AbortController();
      const reason = new DOMException("Stopped", "AbortError");
      controller.abort(reason);
      fetchMock.mockResolvedValue(new Response("must not fetch"));

      const pending =
        source === "request"
          ? fetchWithErrorHandlers(
              new Request(url, { signal: controller.signal })
            )
          : fetchWithErrorHandlers(url, { signal: controller.signal });

      await expect(pending).rejects.toBe(reason);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("does not retry or replace an abort reason that is itself a TypeError", async () => {
    const controller = new AbortController();
    const reason = new TypeError("Caller canceled");
    fetchMock.mockImplementationOnce(() => {
      controller.abort(reason);
      return Promise.reject(reason);
    });

    await expect(
      fetchWithErrorHandlers(url, { signal: controller.signal })
    ).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not start another GET after cancellation during retry backoff", async () => {
    const controller = new AbortController();
    const reason = new DOMException("Stopped during backoff", "AbortError");
    fetchMock.mockRejectedValue(new TypeError("Network failure"));
    const result = fetchWithErrorHandlers(url, {
      signal: controller.signal,
    }).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    controller.abort(reason);
    await vi.advanceTimersByTimeAsync(500);

    expect(await result).toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["replacement", "null"] as const)(
    "honors an explicit %s signal override on a Request",
    async (override) => {
      const original = new AbortController();
      original.abort();
      const replacement = new AbortController();
      fetchMock.mockImplementationOnce((_input, init) => {
        expect(init?.signal?.aborted).toBe(false);
        return Promise.resolve(new Response(null, { status: 204 }));
      });

      const response = await fetchWithErrorHandlers(
        new Request(url, { signal: original.signal }),
        { signal: override === "null" ? null : replacement.signal }
      );

      expect(response.status).toBe(204);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it.each([undefined, "Existing actionable cause"])(
    "keeps the server error envelope without retrying (cause: %s)",
    async (cause) => {
      fetchMock.mockResolvedValueOnce(
        Response.json(
          { code: "bad_request:api", cause, message: "Server explanation" },
          { status: 400 }
        )
      );

      const error = await fetchWithErrorHandlers(url).catch(
        (failure: unknown) => failure
      );
      expect(error).toBeInstanceOf(ChatbotError);
      expect(error).toMatchObject({
        type: "bad_request",
        cause: cause ?? "Server explanation",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("does not replay a response whose stream fails after headers", async () => {
    const failure = new TypeError("Stream connection lost");
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(failure);
          },
        })
      )
    );

    const response = await fetchWithErrorHandlers(url, { method: "POST" });
    await expect(response.text()).rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retains the request timeout without retrying an expired read", async () => {
    fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason)
          );
        })
    );
    const result = fetchWithErrorHandlers(url).catch((error: unknown) => error);

    // The client waits just past the route's 285 s turn ceiling (#531).
    await vi.advanceTimersByTimeAsync(295_000);

    expect(await result).toMatchObject({ name: "TimeoutError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
