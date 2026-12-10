import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const origin = "https://zooka-ai.com";
const worker = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8"
);
const offlinePage = readFileSync(
  new URL("../../public/offline.html", import.meta.url),
  "utf8"
);

function request(path: string, init: RequestInit = {}, navigate = false) {
  const req = new Request(new URL(path, origin), init);
  if (navigate) Object.defineProperty(req, "mode", { value: "navigate" });
  return req;
}

// Node's Response constructor doesn't supply the fetch-only URL/type fields.
function networkResponse(
  req: Request,
  body: string,
  headers: HeadersInit,
  redirected = false
) {
  function metadata(response: Response): Response {
    const clone = response.clone.bind(response);
    return Object.defineProperties(response, {
      url: { value: req.url },
      type: { value: "basic" },
      redirected: { value: redirected },
      clone: { value: () => metadata(clone()) },
    });
  }
  return metadata(new Response(body, { headers }));
}

const publicHtml = {
  "cache-control": "public, max-age=0, must-revalidate",
  "content-type": "text/html",
};
const publicPng = { ...publicHtml, "content-type": "image/png" };

class MemoryCache {
  readonly records = new Map<string, Response>();
  async match(req: Request) {
    return this.records.get(req.url)?.clone();
  }
  async put(req: Request, res: Response) {
    this.records.set(req.url, res.clone());
  }
}

type WorkerEvent = {
  request?: Request;
  respondWith?: (response: Promise<Response>) => void;
  waitUntil?: (work: Promise<void>) => void;
};

function browser() {
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const stores = new Map<string, MemoryCache>();
  const claim = vi.fn();
  const skipWaiting = vi.fn();
  const network = vi.fn(async (req: Request, _init?: RequestInit) =>
    new URL(req.url).pathname === "/offline.html"
      ? networkResponse(req, offlinePage, publicHtml)
      : networkResponse(req, "Public icon", publicPng)
  );
  const cacheStorage = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new MemoryCache());
      return stores.get(name)!;
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async keys() {
      return [...stores.keys()];
    },
    // Model a real origin-wide lookup, including old caches, to catch regressions.
    async match(req: Request | string) {
      const key = typeof req === "string" ? request(req) : req;
      for (const store of stores.values()) {
        const hit = await store.match(key);
        if (hit) return hit;
      }
    },
  };
  runInNewContext(worker, {
    self: {
      location: { origin },
      clients: { claim },
      skipWaiting,
      addEventListener: (name: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(name, handler),
    },
    caches: cacheStorage,
    fetch: network,
    Request,
    Response,
    URL,
  });
  return {
    cacheStorage,
    stores,
    claim,
    network,
    skipWaiting,
    lifecycle(name: "install" | "activate") {
      let work: Promise<void> | undefined;
      handlers.get(name)!({
        waitUntil: (promise) => {
          work = promise;
        },
      });
      return work;
    },
    handle(req: Request) {
      let result: Promise<Response> | undefined;
      handlers.get("fetch")!({
        request: req,
        respondWith: (p) => {
          result = p;
        },
      });
      return result;
    },
    offline() {
      network.mockRejectedValue(new TypeError("Network unavailable"));
    },
  };
}

describe("service worker privacy during account changes", () => {
  it("evicts both legacy caches, claims prior clients, and keeps unrelated caches", async () => {
    const sw = browser();
    for (const name of ["zooka-v1-static", "zooka-v1-pages", "unrelated-app"])
      await sw.cacheStorage.open(name);
    await sw.lifecycle("install");
    for (const [req] of sw.network.mock.calls) {
      expect(req.credentials).toBe("omit");
      expect(req.redirect).toBe("error");
    }
    await sw.lifecycle("activate");
    expect(sw.stores.has("zooka-v1-static")).toBe(false);
    expect(sw.stores.has("zooka-v1-pages")).toBe(false);
    expect(sw.stores.has("unrelated-app")).toBe(true);
    expect(sw.skipWaiting).toHaveBeenCalledOnce();
    expect(sw.claim).toHaveBeenCalledOnce();
  });

  it.each([
    "/chat/example",
    "/",
    "/workspace/documents/example",
    "/orphansservice/assistant",
    "/en/chat/example",
    "/en?next=%2Fchat%2Fexample",
    "/ar",
    "/about",
  ])(
    "never replays a signed-in document at %s, even before old caches are purged",
    async (path) => {
      const sw = browser();
      const navigation = request(path, { credentials: "include" }, true);
      const privatePage = networkResponse(
        navigation,
        "PRIVATE ACCOUNT A CONTENT",
        publicHtml
      );
      const old = await sw.cacheStorage.open("zooka-v1-pages");
      await old.put(navigation, privatePage);
      await sw.lifecycle("install");
      sw.network.mockResolvedValueOnce(privatePage);
      expect(await (await sw.handle(navigation))?.text()).toBe(
        "PRIVATE ACCOUNT A CONTENT"
      );
      expect(sw.network).toHaveBeenLastCalledWith(navigation, {
        cache: "no-store",
      });
      for (const [name, cache] of sw.stores) {
        if (name !== "zooka-v1-pages")
          expect(cache.records.has(navigation.url)).toBe(false);
      }
      sw.offline();
      expect(await (await sw.handle(navigation))?.text()).toBe(offlinePage);
      await sw.lifecycle("activate");
      expect(await (await sw.handle(navigation))?.text()).toBe(offlinePage);
    }
  );

  it("activates even when install cannot fetch the shell, and serves a generic offline response", async () => {
    const sw = browser();
    await sw.cacheStorage.open("zooka-v1-pages");
    sw.offline();
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    expect(sw.stores.has("zooka-v1-pages")).toBe(false);
    expect(sw.claim).toHaveBeenCalledOnce();
    const res = await sw.handle(request("/chat/account-A", {}, true));
    expect(res?.status).toBe(503);
    expect(await res?.text()).toContain("offline");
  });

  it("leaves API, Flight, prefetch, and cross-origin requests to the browser without a fallback", () => {
    const sw = browser();
    const cases = [
      request("/api"),
      request("/api/workspace/files/export.png", {}, true),
      request("/_next/data/build-id/chat/example.json", {}, true),
      request("/ar?_rsc=abc", {}, true),
      request("/ar", { headers: { RSC: "1" } }, true),
      request("/images/test.png", { headers: { accept: "text/x-component" } }),
      request("/about", { headers: { "next-router-prefetch": "1" } }, true),
      request("/about", { headers: { "next-url": "/chat/example" } }, true),
      request("https://other.example/about", {}, true),
      request("/api/chat", { method: "POST" }),
      request("/workspace/upload/picture.png"),
      request("/_next/image?url=%2Fapi%2Ffile"),
      request("/images/test.png?token=private"),
      request("/images/test.png", {
        headers: { authorization: "Bearer example" },
      }),
    ];
    for (const req of cases) expect(sw.handle(req)).toBeUndefined();
    expect(sw.network).not.toHaveBeenCalled();
    expect(sw.stores.size).toBe(0);
  });

  it("retains public static files offline without credentials or legacy cache lookups", async () => {
    const sw = browser();
    const asset = request("/images/landing-hero.webp");
    const old = await sw.cacheStorage.open("zooka-v1-static");
    await old.put(asset, networkResponse(asset, "PRIVATE", publicPng));
    sw.network.mockImplementation(async (req) =>
      networkResponse(req, "public image bytes", {
        ...publicPng,
        "content-type": "image/webp",
      })
    );
    expect(await (await sw.handle(asset))?.text()).toBe("public image bytes");
    const [anonymous] = sw.network.mock.calls[0];
    expect(anonymous.credentials).toBe("omit");
    expect(anonymous.url).toBe(asset.url);
    sw.offline();
    expect(await (await sw.handle(asset))?.text()).toBe("public image bytes");
    expect(sw.network).toHaveBeenCalledTimes(1);
  });

  it("serves cookie-protected preview assets from the network without storing them", async () => {
    const sw = browser();
    const asset = request("/_next/static/chunks/preview.js", {
      credentials: "include",
    });
    sw.network.mockImplementation(async (req) => {
      if (req.credentials === "omit") throw new TypeError("SSO redirect");
      return networkResponse(req, "Authorized preview bytes", {
        "content-type": "text/javascript",
        "cache-control": "public, max-age=31536000",
      });
    });
    expect(await (await sw.handle(asset))?.text()).toBe(
      "Authorized preview bytes"
    );
    expect(sw.network.mock.calls.map(([req]) => req.credentials)).toEqual([
      "omit",
      "include",
    ]);
    sw.offline();
    await expect(sw.handle(asset)).rejects.toThrow("Network unavailable");
    for (const cache of sw.stores.values())
      expect(cache.records.has(asset.url)).toBe(false);
  });

  it.each([
    [{ ...publicPng, "cache-control": "private, max-age=3600" }, false],
    [{ ...publicPng, "cache-control": "public, no-store" }, false],
    [{ ...publicPng, "cache-control": "public, no-cache" }, false],
    [{ ...publicPng, vary: "accept-encoding, cookie" }, false],
    [{ ...publicPng, "set-cookie": "account=1" }, false],
    [{ ...publicPng, "content-type": "text/x-component" }, false],
    [publicHtml, false],
    [publicPng, true],
  ] as const)(
    "refuses to store private, redirected or type-confused assets",
    async (headers, redirected) => {
      const sw = browser();
      const asset = request("/icons/new.png");
      sw.network.mockImplementation(async (req) =>
        networkResponse(req, "uncacheable", headers, redirected)
      );
      expect(await (await sw.handle(asset))?.text()).toBe("uncacheable");
      sw.offline();
      await expect(sw.handle(asset)).rejects.toThrow("Network unavailable");
      for (const cache of sw.stores.values())
        expect(cache.records.has(asset.url)).toBe(false);
    }
  );
});
