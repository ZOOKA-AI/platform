import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "https://preview.example";
const OFFLINE = "Generic offline page";
const source = readFileSync("public/sw.js", "utf8");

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
  let cacheFailure: "open" | "match" | "delete" | null = null;
  const stores = new Map<string, Map<string, Response>>();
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
    if (cacheFailure === "open") {
      throw new Error("CacheStorage is unavailable");
    }
    const items = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, items);
    return {
      match: async (request: RequestInfo | URL) => {
        if (cacheFailure === "match") {
          throw new Error("Cache reads are unavailable");
        }
        return items.get(key(request))?.clone();
      },
      put: async (request: RequestInfo | URL, response: Response) => {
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
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: RequestInfo | URL) => {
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
  });

  return {
    stores,
    network,
    open,
    claim,
    skipWaiting,
    failCacheAt(method: "open" | "match" | "delete") {
      cacheFailure = method;
    },
    async lifecycle(type: "install" | "activate") {
      const work: Promise<unknown>[] = [];
      listeners.get(type)?.({ waitUntil: (promise) => work.push(promise) });
      await Promise.all(work);
    },
    async request(path: string, navigate = false, init?: RequestInit) {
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
      await Promise.all(work);
      return result;
    },
  };
}

const offlineError = () => Promise.reject(new TypeError("Network is offline"));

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
