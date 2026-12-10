import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPublicWebEndpoint } from "@/lib/public-web-status";

describe("public web status probe", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("checks the exact same-origin health endpoint anonymously", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => new Response("pong"));
    vi.stubGlobal("fetch", fetch);

    await expect(checkPublicWebEndpoint(controller)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith("/ping", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
  });

  it.each([
    { body: "pong", status: 503 },
    { body: "<html>Sign in</html>", status: 200 },
  ])(
    "does not report an unexpected $status reply as reachable",
    async (reply) => {
      vi.stubGlobal("fetch", async () => new Response(reply.body, reply));

      await expect(checkPublicWebEndpoint(new AbortController())).resolves.toBe(
        false
      );
    }
  );

  it("resolves as unverified after five seconds when the request stalls", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      async () =>
        await new Promise<Response>((_, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(controller.signal.reason),
            { once: true }
          );
        })
    );

    const check = checkPublicWebEndpoint(controller);
    await vi.advanceTimersByTimeAsync(4999);
    expect(controller.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(check).resolves.toBe(false);
    expect(controller.signal.aborted).toBe(true);
  });
});
