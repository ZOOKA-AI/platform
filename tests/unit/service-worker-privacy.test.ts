import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://preview.example";
const OFFLINE = "Generic offline page";
const source = readFileSync("public/sw.js", "utf8");

function neverSettles<T>() {
  return new Promise<T>(() => {
    // Deliberately ignore cancellation to exercise the outer deadline as well.
  });
}

class BrowserRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === "string" ? new URL(input, ORIGIN) : input, init);
  }
}

function key(input: RequestInfo | URL) {
  return input instanceof Request
    ? input.url
    : new URL(String(input), ORIGIN).href;
}

interface WorkerEvent {
  request?: Request;
  waitUntil(promise: Promise<unknown>): void;
  respondWith?(promise: Promise<Response>): void;
}

function worker() {
  let cacheFailure:
    | "open"
    | "match"
    | "delete"
    | "keys"
    | "delete-cache"
    | null = null;
  let cacheHang: "open" | "match" | "put" | "keys" | "delete-cache" | null =
    null;
  const stores = new Map<string, Map<string, Response>>();
  const cacheMatches = vi.fn();
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const network = vi.fn(
    async (request: RequestInfo | URL, _init?: RequestInit) => {
      const path = new URL(key(request)).pathname;
      return new Response(path === "/offline.html" ? OFFLINE : "Public icon", {
        headers: {
          "Content-Type": path === "/offline.html" ? "text/html" : "image/png",
        },
      });
    }
  );
  const open = async (name: string) => {
    if (cacheHang === "open") {
      return neverSettles<never>();
    }
    if (cacheFailure === "open") {
      throw new Error("CacheStorage is unavailable");
    }
    const items = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, items);
    return {
      match: async (request: RequestInfo | URL) => {
        cacheMatches(name, key(request));
        if (cacheHang === "match") {
          return neverSettles<never>();
        }
        if (cacheFailure === "match") {
          throw new Error("Cache reads are unavailable");
        }
        return items.get(key(request))?.clone();
      },
      put: async (request: RequestInfo | URL, response: Response) => {
        if (cacheHang === "put") {
          return neverSettles<never>();
        }
        // Cache.put resolves only after consuming the response body.
        await response.clone().arrayBuffer();
        items.set(key(request), response.clone());
      },
      delete: async (request: RequestInfo | URL) => {
        if (cacheFailure === "delete") {
          throw new Error("Cache deletes are unavailable");
        }
        return items.delete(key(request));
      },
      addAll: async (requests: Request[]) => {
        for (const request of requests) {
          items.set(key(request), (await network(request)).clone());
        }
      },
    };
  };
  const deleteCache = vi.fn(async (name: string) => {
    if (cacheHang === "delete-cache") {
      return neverSettles<never>();
    }
    if (cacheFailure === "delete-cache") {
      throw new Error("Cache cleanup is unavailable");
    }
    return stores.delete(name);
  });
  const caches = {
    open,
    keys: async () => {
      if (cacheHang === "keys") {
        return neverSettles<never>();
      }
      if (cacheFailure === "keys") {
        throw new Error("Cache listing is unavailable");
      }
      return [...stores.keys()];
    },
    delete: deleteCache,
    match: async (request: RequestInfo | URL) => {
      cacheMatches("all-caches", key(request));
      for (const items of stores.values()) {
        const response = items.get(key(request));
        if (response) {
          return response.clone();
        }
      }
      return undefined;
    },
  };
  const claim = vi.fn();
  const skipWaiting = vi.fn();
  runInNewContext(source, {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (
        type: string,
        listener: (event: WorkerEvent) => void
      ) => listeners.set(type, listener),
      skipWaiting,
      clients: { claim },
    },
    caches,
    fetch: network,
    Request: BrowserRequest,
    Response,
    URL,
    AbortController,
    DOMException,
    setTimeout,
    clearTimeout,
  });

  return {
    stores,
    cacheMatches,
    deleteCache,
    network,
    open,
    claim,
    skipWaiting,
    failCacheAt(method: "open" | "match" | "delete" | "keys" | "delete-cache") {
      cacheFailure = method;
    },
    hangCacheAt(method: "open" | "match" | "put" | "keys" | "delete-cache") {
      cacheHang = method;
    },
    restoreCache() {
      cacheHang = null;
      cacheFailure = null;
    },
    async lifecycle(type: "install" | "activate") {
      const work: Promise<unknown>[] = [];
      listeners.get(type)?.({ waitUntil: (promise) => work.push(promise) });
      await Promise.all(work);
    },
    async request(
      path: string,
      navigate = false,
      init?: RequestInit,
      waitForBackground = true
    ) {
      const request = new BrowserRequest(path, init);
      if (navigate) {
        Object.defineProperty(request, "mode", { value: "navigate" });
      }
      let response: Promise<Response> | undefined;
      const work: Promise<unknown>[] = [];
      listeners.get("fetch")?.({
        request,
        waitUntil: (promise) => work.push(promise),
        respondWith: (promise) => {
          response = promise;
        },
      });
      const result = await (response ?? network(request));
      if (waitForBackground) {
        await Promise.all(work);
      }
      return result;
    },
  };
}

const offlineError = () => Promise.reject(new TypeError("Network is offline"));
afterEach(() => vi.useRealTimers());

describe("bounded activation cleanup and offline shell", () => {
  it.each([
    { method: "keys", hangs: true },
    { method: "delete-cache", hangs: true },
    { method: "keys", hangs: false },
    { method: "delete-cache", hangs: false },
  ] as const)(
    "claims clients even when optional $method cleanup hangs=$hangs",
    async ({ method, hangs }) => {
      vi.useFakeTimers();
      const sw = worker();
      for (const name of [
        "zooka-v1-pages",
        "zooka-v2-static",
        "zooka-v3-static",
        "other-application-cache",
      ]) {
        await (await sw.open(name)).put(
          "/workspace/home",
          new Response("Old account A page")
        );
      }
      if (hangs) {
        sw.hangCacheAt(method);
      } else {
        sw.failCacheAt(method);
      }
      const activation = sw.lifecycle("activate");
      activation.catch(() => undefined);
      await vi.advanceTimersByTimeAsync(499);
      if (hangs) {
        expect(sw.claim).not.toHaveBeenCalled();
      }
      await vi.advanceTimersByTimeAsync(1);
      expect(sw.claim).toHaveBeenCalledOnce();
      await activation;
      expect(vi.getTimerCount()).toBe(0);
      expect(sw.stores.has("zooka-v3-static")).toBe(true);
      expect(sw.stores.has("other-application-cache")).toBe(true);
      if (method === "delete-cache") {
        expect(sw.deleteCache.mock.calls.map(([name]) => name).sort()).toEqual([
          "zooka-v1-pages",
          "zooka-v2-static",
        ]);
      } else {
        expect(sw.deleteCache).not.toHaveBeenCalled();
      }
      sw.network.mockImplementation(offlineError);
      const offline = await sw.request("/workspace/home", true);
      expect(offline.status).toBe(503);
      expect(await offline.text()).toBe("offline");
      expect(sw.cacheMatches.mock.calls).toEqual([
        ["zooka-v3-static", key("/offline.html")],
      ]);
    }
  );

  it.each(["open", "match"] as const)(
    "returns a generic 503 when the current offline shell cache %s hangs",
    async (method) => {
      vi.useFakeTimers();
      const sw = worker();
      await (await sw.open("zooka-v1-pages")).put(
        "/workspace/home",
        new Response("Account A private page")
      );
      await (await sw.open("other-application-cache")).put(
        "/offline.html",
        new Response("Other cached page")
      );
      sw.hangCacheAt(method);
      sw.network.mockImplementation(offlineError);
      const pending = sw.request("/workspace/home", true);
      let response: Response | undefined;
      pending.then((value) => {
        response = value;
      });
      await vi.advanceTimersByTimeAsync(499);
      expect(response).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(response?.status).toBe(503);
      expect(await (await pending).text()).toBe("offline");
      expect(response?.headers.get("cache-control")).toBe("no-store");
      expect(sw.network).toHaveBeenCalledOnce();
      expect(sw.network).toHaveBeenCalledWith(expect.any(Request), {
        cache: "no-store",
      });
      expect(sw.cacheMatches.mock.calls).toEqual(
        method === "match" ? [["zooka-v3-static", key("/offline.html")]] : []
      );
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("does not impose the optional cache deadline on the original navigation network request", async () => {
    vi.useFakeTimers();
    const sw = worker();
    let release!: (response: Response) => void;
    sw.network.mockImplementation(
      async () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );
    const pending = sw.request("/workspace/home", true);
    let finished = false;
    pending.then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(finished).toBe(false);
    expect(sw.network).toHaveBeenCalledOnce();
    expect(sw.network).toHaveBeenCalledWith(expect.any(Request), {
      cache: "no-store",
    });
    expect(sw.cacheMatches).not.toHaveBeenCalled();
    release(new Response("Original navigation content"));
    expect(await (await pending).text()).toBe("Original navigation content");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("service worker bounded optional work", () => {
  it("clears a successful public attempt's deadline without aborting it later", async () => {
    vi.useFakeTimers();
    const sw = worker();
    const pending = sw.request("/images/complete.png");
    await vi.advanceTimersByTimeAsync(0);
    expect(await (await pending).text()).toBe("Public icon");
    const attempt = sw.network.mock.calls[0][1]?.signal;
    expect(attempt?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(attempt?.aborted).toBe(false);
    expect(sw.network).toHaveBeenCalledOnce();
  });

  it("never retries or caches a non-GET request, even when its response looks like a protection challenge", async () => {
    vi.useFakeTimers();
    const sw = worker();
    sw.network.mockResolvedValue(
      new Response("Synthetic challenge", { status: 403 })
    );
    const response = await sw.request("/_next/static/chunks/write.js", false, {
      method: "POST",
      body: "synthetic request body",
    });
    expect(response.status).toBe(403);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sw.network).toHaveBeenCalledOnce();
    expect((sw.network.mock.calls[0][0] as Request).method).toBe("POST");
    expect(sw.network.mock.calls[0][1]).toBeUndefined();
    expect(sw.stores.size).toBe(0);
  });

  it("times out a hung anonymous fetch, preserves the original signal, and never caches its authenticated fallback", async () => {
    vi.useFakeTimers();
    const sw = worker();
    const original = new AbortController();
    let releaseAnonymous!: (response: Response) => void;
    sw.network.mockImplementation(async (_request, init) =>
      init?.credentials === "omit"
        ? new Promise<Response>((resolve) => {
            releaseAnonymous = resolve;
          })
        : new Response("Session bundle", {
            headers: {
              "Content-Type": "application/javascript",
              "Cache-Control": "public,max-age=600",
            },
          })
    );
    const pending = sw.request("/_next/static/chunks/hung.js", false, {
      signal: original.signal,
      credentials: "include",
    });
    let finished = false;
    pending.then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(finished).toBe(false);
    expect(sw.network).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toBe(true);
    expect(await (await pending).text()).toBe("Session bundle");
    expect(sw.network).toHaveBeenCalledTimes(2);
    const [request, first] = sw.network.mock.calls[0];
    expect(first?.signal?.aborted).toBe(true);
    expect((request as Request).signal.aborted).toBe(false);
    expect((request as Request).credentials).toBe("include");
    expect(original.signal.aborted).toBe(false);
    expect(sw.network).toHaveBeenNthCalledWith(2, request, {
      cache: "no-store",
    });
    releaseAnonymous(
      new Response("Late public response", {
        headers: { "Content-Type": "application/javascript" },
      })
    );
    await vi.advanceTimersByTimeAsync(0);
    expect([...sw.stores.values()].every((items) => items.size === 0)).toBe(
      true
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["before", "during"] as const)(
    "preserves cancellation %s the anonymous request without a second fetch",
    async (when) => {
      vi.useFakeTimers();
      const sw = worker();
      const controller = new AbortController();
      sw.network.mockImplementation(async () => neverSettles<Response>());
      if (when === "before") {
        controller.abort(new DOMException("Cancelled", "AbortError"));
      }
      const pending = sw.request("/_next/static/chunks/cancelled.js", false, {
        signal: controller.signal,
      });
      let rejection: unknown;
      pending.catch((error) => {
        rejection = error;
      });
      await vi.advanceTimersByTimeAsync(0);
      if (when === "during") {
        controller.abort(new DOMException("Cancelled", "AbortError"));
      }
      await vi.advanceTimersByTimeAsync(0);
      expect(rejection).toMatchObject({ name: "AbortError" });
      expect(sw.network).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
      if (when === "during") {
        expect(sw.network.mock.calls[0][1]?.signal?.aborted).toBe(true);
      }
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("bounds a stalled public response body before returning or caching it", async () => {
    vi.useFakeTimers();
    const sw = worker();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    sw.network.mockImplementation(async (_request, init) => {
      if (init?.credentials !== "omit") {
        return new Response("Recovered bundle");
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
        },
      });
      init.signal?.addEventListener(
        "abort",
        () => stream.error(init.signal?.reason),
        { once: true }
      );
      return new Response(body, {
        headers: { "Content-Type": "application/javascript" },
      });
    });
    const pending = sw.request("/_next/static/chunks/body.js");
    let finished = false;
    pending.then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toBe(true);
    expect(await (await pending).text()).toBe("Recovered bundle");
    expect(sw.network).toHaveBeenCalledTimes(2);
    expect([...sw.stores.values()].every((items) => items.size === 0)).toBe(
      true
    );
  });

  it.each(["open", "match"] as const)(
    "does not let a hung cache %s block a static network response",
    async (method) => {
      vi.useFakeTimers();
      const sw = worker();
      sw.hangCacheAt(method);
      const pending = sw.request("/images/available.png");
      let finished = false;
      pending.then(() => {
        finished = true;
      });
      await vi.advanceTimersByTimeAsync(499);
      expect(sw.network).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(finished).toBe(true);
      expect(await (await pending).text()).toBe("Public icon");
      expect(sw.network).toHaveBeenCalledOnce();
    }
  );

  it("does not delay a usable static response while optional cache storage is hung", async () => {
    vi.useFakeTimers();
    const sw = worker();
    sw.hangCacheAt("put");
    const pending = sw.request(
      "/images/cache-write.png",
      false,
      undefined,
      false
    );
    let finished = false;
    pending.then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(finished).toBe(true);
    expect(await (await pending).text()).toBe("Public icon");
    await vi.advanceTimersByTimeAsync(500);
    expect(vi.getTimerCount()).toBe(0);
    expect(sw.network).toHaveBeenCalledOnce();
  });

  it.each(["network", "body", "cache-open", "cache-put"] as const)(
    "finishes optional precaching and activates despite hung %s",
    async (kind) => {
      vi.useFakeTimers();
      const sw = worker();
      await (await sw.open("zooka-v1-pages")).put(
        "/chat/saved",
        new Response("Old account page")
      );
      if (kind === "cache-open") {
        sw.hangCacheAt("open");
      }
      if (kind === "cache-put") {
        sw.hangCacheAt("put");
      }
      if (kind === "network") {
        sw.network.mockImplementation(async () => neverSettles<Response>());
      }
      if (kind === "body") {
        sw.network.mockImplementation(async (request, init) => {
          const signal = init?.signal ?? (request as Request).signal;
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              signal?.addEventListener(
                "abort",
                () => controller.error(signal.reason),
                { once: true }
              );
            },
          });
          return new Response(body, {
            headers: {
              "Content-Type": key(request).endsWith("offline.html")
                ? "text/html"
                : "image/png",
            },
          });
        });
      }
      const install = sw.lifecycle("install");
      let finished = false;
      install.then(() => {
        finished = true;
      });
      await vi.advanceTimersByTimeAsync(4000);
      expect(finished).toBe(true);
      await install;
      expect(sw.skipWaiting).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      for (const [input, init] of sw.network.mock.calls) {
        expect(init?.credentials ?? (input as Request).credentials).toBe(
          "omit"
        );
      }
      await sw.lifecycle("activate");
      expect(sw.claim).toHaveBeenCalledOnce();
      expect(sw.stores.has("zooka-v1-pages")).toBe(false);
    }
  );
});

describe("service worker personal-content privacy", () => {
  it.each([
    "unauthorized",
    "forbidden",
    "redirect",
    "html",
    "opaque-redirect",
    "opaque",
    "rejected",
  ])(
    "loads protected static assets with the original request after an unauthenticated %s response",
    async (challenge) => {
      const sw = worker();
      const path = "/_next/static/chunks/protected.js";
      sw.network.mockImplementation(async (_request, init) => {
        if (init?.credentials === "omit") {
          if (challenge === "rejected") {
            throw new TypeError("Deployment redirect rejected by CORS");
          }
          const response = new Response("Deployment sign-in", {
            status:
              challenge === "unauthorized"
                ? 401
                : challenge === "forbidden"
                  ? 403
                  : 200,
            headers: {
              "Content-Type":
                challenge === "html"
                  ? "text/html; charset=utf-8"
                  : "text/plain",
            },
          });
          if (challenge === "redirect") {
            Object.defineProperty(response, "redirected", { value: true });
          }
          if (challenge === "opaque-redirect") {
            Object.defineProperty(response, "type", {
              value: "opaqueredirect",
            });
          }
          if (challenge === "opaque") {
            Object.defineProperty(response, "type", { value: "opaque" });
            Object.defineProperty(response, "status", { value: 0 });
          }
          return response;
        }
        return new Response("Protected bundle ready", {
          headers: {
            "Content-Type": "application/javascript",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      });
      const response = await sw.request(path, false, {
        credentials: "include",
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("Protected bundle ready");
      expect(sw.network).toHaveBeenCalledTimes(2);
      const original = sw.network.mock.calls[0][0] as Request;
      expect(original.credentials).toBe("include");
      expect(sw.network).toHaveBeenNthCalledWith(2, original, {
        cache: "no-store",
      });
      for (const items of sw.stores.values()) {
        expect(items.has(key(path))).toBe(false);
      }
    }
  );

  it("never reuses an authenticated static fallback after account A switches to B offline", async () => {
    const sw = worker();
    const path = "/_next/static/chunks/account-bundle.js";
    let account = "Account A";
    sw.network.mockImplementation(async (_request, init) =>
      init?.credentials === "omit"
        ? new Response("Sign in", { status: 401 })
        : new Response(account, {
            headers: {
              "Content-Type": "application/javascript",
              "Cache-Control": "public, max-age=600",
            },
          })
    );
    expect(await (await sw.request(path)).text()).toBe("Account A");
    account = "Account B";
    sw.network.mockClear();
    sw.network.mockImplementation(offlineError);
    await expect(sw.request(path)).rejects.toThrow("Network is offline");
    expect(sw.network).toHaveBeenCalledTimes(2);
    for (const items of sw.stores.values()) {
      expect(items.has(key(path))).toBe(false);
    }
  });

  it("never retries offline-shell precaching with authenticated credentials", async () => {
    const sw = worker();
    sw.network.mockResolvedValue(
      new Response("Deployment sign-in", {
        status: 401,
        headers: { "Content-Type": "text/html" },
      })
    );
    await sw.lifecycle("install");
    expect(sw.network).toHaveBeenCalledTimes(3);
    for (const [input] of sw.network.mock.calls) {
      expect((input as Request).credentials).toBe("omit");
    }
    expect([...sw.stores.values()].every((items) => items.size === 0)).toBe(
      true
    );
  });

  it.each(["open", "match", "delete"] as const)(
    "keeps online assets and navigation available when cache %s fails",
    async (method) => {
      const sw = worker();
      await (await sw.open("zooka-v3-static")).put(
        "/images/test.png",
        new Response("Unsafe cached page", {
          headers: { "Content-Type": "text/html" },
        })
      );
      sw.failCacheAt(method);
      sw.network.mockImplementation(
        async () =>
          new Response("Fresh network content", {
            headers: { "Content-Type": "image/png" },
          })
      );
      expect(await (await sw.request("/images/test.png")).text()).toBe(
        "Fresh network content"
      );
      expect(sw.network).toHaveBeenLastCalledWith(expect.any(Request), {
        credentials: "omit",
        signal: expect.any(AbortSignal),
      });
      expect(await (await sw.request("/workspace/home", true)).text()).toBe(
        "Fresh network content"
      );
      expect(sw.network).toHaveBeenLastCalledWith(expect.any(Request), {
        cache: "no-store",
      });
    }
  );

  it("can replace the unsafe worker even when public precache requests fail", async () => {
    const sw = worker();
    await (await sw.open("zooka-v1-pages")).put(
      "/workspace/home",
      new Response("Old personal page")
    );
    sw.network.mockImplementation(offlineError);
    await sw.lifecycle("install");
    expect(sw.skipWaiting).toHaveBeenCalledOnce();
    await sw.lifecycle("activate");
    expect(sw.stores.has("zooka-v1-pages")).toBe(false);
  });

  it.each([
    "/workspace/home",
    "/chat/saved",
    "/settings/integrations",
    "/login",
    "/",
  ])(
    "never exposes A's %s navigation to B after a same-browser account switch offline",
    async (path) => {
      const sw = worker();
      await sw.lifecycle("install");
      sw.network.mockResolvedValue(
        new Response("Account A private content", {
          headers: {
            "Content-Type": "text/html",
            "Cache-Control": "private, no-store",
          },
        })
      );
      expect(await (await sw.request(path, true)).text()).toBe(
        "Account A private content"
      );
      sw.network.mockImplementation(offlineError);
      const b = await sw.request(path, true);
      expect(await b.text()).toBe(OFFLINE);
      for (const items of sw.stores.values()) {
        expect(items.has(key(path))).toBe(false);
      }
    }
  );

  it("fetches new navigation content with no HTTP cache reuse and never stores public-looking HTML", async () => {
    const sw = worker();
    await sw.lifecycle("install");
    sw.network.mockResolvedValue(
      new Response("Account B", {
        headers: {
          "Content-Type": "text/html",
          "Cache-Control": "public, max-age=600",
        },
      })
    );
    expect(await (await sw.request("/workspace/home", true)).text()).toBe(
      "Account B"
    );
    expect(sw.network).toHaveBeenLastCalledWith(expect.any(Request), {
      cache: "no-store",
    });
    for (const items of sw.stores.values()) {
      expect(items.has(key("/workspace/home"))).toBe(false);
    }
  });

  it("purges old ZOOKA pages and static assets on activation without deleting unrelated caches", async () => {
    const sw = worker();
    for (const name of [
      "zooka-v1-pages",
      "zooka-v1-static",
      "zooka-v0-pages",
      "zooka-v2-pages",
      "zooka-v2-static",
      "zooka-v3-pages",
      "zooka-v3-static",
      "other-application-cache",
    ]) {
      await (await sw.open(name)).put(
        "/workspace/home",
        new Response("Previously cached content")
      );
    }
    await sw.lifecycle("activate");
    expect([...sw.stores.keys()].sort()).toEqual([
      "other-application-cache",
      "zooka-v3-static",
    ]);
    expect(sw.claim).toHaveBeenCalledOnce();
  });

  it("never reads a page from an old or unrelated cache, even before activation completes", async () => {
    const sw = worker();
    await (await sw.open("zooka-v1-pages")).put(
      "/settings/integrations",
      new Response("Account A cached page")
    );
    await (await sw.open("other-application-cache")).put(
      "/offline.html",
      new Response("Unrelated cached HTML")
    );
    await sw.lifecycle("install");
    sw.network.mockImplementation(offlineError);
    expect(
      await (await sw.request("/settings/integrations", true)).text()
    ).toBe(OFFLINE);
  });

  it("returns a generic uncached 503 when the offline shell is unavailable", async () => {
    const sw = worker();
    sw.network.mockImplementation(offlineError);
    const response = await sw.request("/chat/saved", true);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    "/workspace/private.png",
    "/chat/file.js",
    "/settings/avatar.svg",
    "/api/private.css",
    "/admin/report.png",
    "/_next/image?url=%2Fapi%2Fprivate.png",
  ])(
    "never caches a private or dynamic resource just because its URL looks static: %s",
    async (path) => {
      const sw = worker();
      sw.network.mockResolvedValue(
        new Response("Account A resource", {
          headers: { "Content-Type": "image/png" },
        })
      );
      await sw.request(path);
      sw.network.mockImplementation(offlineError);
      await expect(sw.request(path)).rejects.toThrow("Network is offline");
      for (const items of sw.stores.values()) {
        expect(items.has(key(path))).toBe(false);
      }
    }
  );

  it.each([
    "/_next/static/chunks/app.js",
    "/icons/icon-192.png",
    "/images/landing-hero.webp",
    "/fonts/public.woff2",
  ])(
    "keeps caching successful public assets under the explicit prefix: %s",
    async (path) => {
      const sw = worker();
      sw.network.mockResolvedValue(
        new Response("Public asset", {
          headers: {
            "Content-Type": path.endsWith(".js")
              ? "application/javascript"
              : "image/png",
          },
        })
      );
      expect(await (await sw.request(path)).text()).toBe("Public asset");
      sw.network.mockImplementation(offlineError);
      expect(await (await sw.request(path)).text()).toBe("Public asset");
      expect(sw.network).toHaveBeenCalledOnce();
    }
  );

  it.each([
    { label: "private", headers: { "Cache-Control": "private, max-age=600" } },
    { label: "no-store", headers: { "Cache-Control": "public, no-store" } },
    { label: "no-cache", headers: { "Cache-Control": "no-cache" } },
    { label: "HTML", headers: { "Content-Type": "text/html; charset=utf-8" } },
    { label: "XHTML", headers: { "Content-Type": "application/xhtml+xml" } },
    { label: "cookie-dependent", headers: { Vary: "Accept-Encoding, Cookie" } },
    { label: "authorization-dependent", headers: { Vary: "Authorization" } },
    { label: "redirected", redirected: true },
    { label: "opaque", responseType: "opaque" },
  ])(
    "refuses to cache a $label response even under a public prefix",
    async ({ headers, redirected, responseType }) => {
      const sw = worker();
      const responseHeaders = new Headers({ "Content-Type": "image/png" });
      for (const [name, value] of Object.entries(headers ?? {})) {
        if (typeof value === "string") {
          responseHeaders.set(name, value);
        }
      }
      const response = new Response("Must never be shared", {
        headers: responseHeaders,
      });
      if (redirected) {
        Object.defineProperty(response, "redirected", { value: true });
      }
      if (responseType) {
        Object.defineProperty(response, "type", { value: responseType });
      }
      sw.network.mockResolvedValue(response);
      await sw.request("/images/test.png");
      sw.network.mockImplementation(offlineError);
      await expect(sw.request("/images/test.png")).rejects.toThrow(
        "Network is offline"
      );
    }
  );

  it("does not retain a private or redirected offline precache response", async () => {
    const sw = worker();
    sw.network.mockResolvedValue(
      new Response("Private redirected page", {
        headers: { "Content-Type": "text/html", "Cache-Control": "private" },
      })
    );
    await sw.lifecycle("install");
    sw.network.mockImplementation(offlineError);
    const response = await sw.request("/workspace/home", true);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("Private redirected page");
  });

  it("ignores an unsafe response already present in the current static cache", async () => {
    const sw = worker();
    await (await sw.open("zooka-v3-static")).put(
      "/images/test.png",
      new Response("Old private HTML", {
        headers: { "Content-Type": "text/html" },
      })
    );
    sw.network.mockResolvedValue(
      new Response("Public image", {
        headers: { "Content-Type": "image/png" },
      })
    );
    expect(await (await sw.request("/images/test.png")).text()).toBe(
      "Public image"
    );
    expect(sw.network).toHaveBeenLastCalledWith(expect.any(Request), {
      credentials: "omit",
      signal: expect.any(AbortSignal),
    });
  });

  it("does not reuse a cached public asset for an explicitly authorized or no-store request", async () => {
    const sw = worker();
    sw.network.mockResolvedValue(
      new Response("Public icon", { headers: { "Content-Type": "image/png" } })
    );
    await sw.request("/icons/icon-192.png");
    sw.network.mockImplementation(
      async () => new Response("Uncached authenticated result")
    );
    for (const init of [
      { headers: { Authorization: "synthetic-user-authorization" } },
      { cache: "no-store" as const },
    ]) {
      expect(
        await (await sw.request("/icons/icon-192.png", false, init)).text()
      ).toBe("Uncached authenticated result");
    }
  });
});

describe("legacy page caches do not survive a failed activation cleanup", () => {
  it("deletes them in the background on a later request", async () => {
    const sw = worker();
    await (await sw.open("zooka-v1-pages")).put(
      "/workspace/home",
      new Response("Old account A page")
    );
    sw.failCacheAt("delete-cache");
    await sw.lifecycle("activate");
    expect(sw.stores.has("zooka-v1-pages")).toBe(true);
    sw.restoreCache();
    sw.network.mockResolvedValue(new Response("ok"));
    await sw.request("/workspace/home", true);
    await vi.waitFor(() => expect(sw.stores.has("zooka-v1-pages")).toBe(false));
    expect(sw.stores.has("zooka-v3-static")).toBe(false);
  });
});
