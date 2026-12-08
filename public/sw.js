/*
 * ZOOKA-AI service worker.
 *
 * Deliberately small and dependency-free (no Workbox, no build step):
 *  - navigation requests: network only, with a generic /offline.html fallback
 *  - static assets under /_next/static, /icons, /images and fonts: cache first
 *  - API routes, other origins and non-GET requests are never touched
 *
 * The worker is registered only in production from components/pwa-register.tsx,
 * so a stale cache can never shadow a development build.
 */

const VERSION = "zooka-v3";
const STATIC_CACHE = `${VERSION}-static`;
const OFFLINE_URL = "/offline.html";

// Assets needed for an offline shell. Kept minimal on purpose.
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      // Public files must not inherit a signed-in session or a redirect to a
      // personalized page. A missing shell must not leave the old worker active.
      try {
        const cache = await caches.open(STATIC_CACHE);
        await Promise.allSettled(
          PRECACHE.map(async (url) => {
            const response = await fetch(
              new Request(url, { cache: "no-store", credentials: "omit" })
            );
            if (isPublicResponse(response, url === OFFLINE_URL)) {
              await cache.put(url, response);
            }
          })
        );
      } catch {
        // Offline navigation can still return an uncached generic 503.
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              /^zooka-v\d+-(?:pages|static)$/.test(key) && key !== STATIC_CACHE
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

function isCacheableStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/images/") ||
    url.pathname.startsWith("/fonts/")
  );
}

function needsOriginalCredentials(response) {
  const type = (response.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return (
    response.status === 401 ||
    response.status === 403 ||
    (response.status >= 300 && response.status < 400) ||
    response.redirected ||
    response.type === "opaque" ||
    response.type === "opaqueredirect" ||
    type === "text/html" ||
    type === "application/xhtml+xml"
  );
}

function isPublicResponse(response, offlineShell = false) {
  if (
    !response ||
    response.status !== 200 ||
    response.redirected ||
    response.type === "opaque" ||
    response.type === "opaqueredirect"
  ) {
    return false;
  }
  const cacheControl = response.headers.get("cache-control") || "";
  const vary = response.headers.get("vary") || "";
  if (
    /\b(?:private|no-store|no-cache)\b/i.test(cacheControl) ||
    /(?:^|,)\s*(?:cookie|authorization|\*)\s*(?:,|$)/i.test(vary)
  ) {
    return false;
  }
  const type = (response.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  // Only the fixed, unauthenticated offline file may be stored as HTML.
  if (offlineShell) {
    return type === "text/html";
  }
  return /^(?:image\/|font\/|text\/css$|(?:application|text)\/(?:java|ecma)script$|application\/(?:font-woff|vnd\.ms-fontobject)$)/.test(
    type
  );
}

function isBypassed(url) {
  return (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/stripe") ||
    url.pathname.startsWith("/webhooks/") ||
    url.pathname.startsWith("/manifest.webmanifest")
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (isBypassed(url)) {
    return;
  }

  // Any navigation can be personalized, including / and /login. Never retain
  // it or consult cached pages, even during activation or an account switch.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request, { cache: "no-store" });
        } catch {
          try {
            const cache = await caches.open(STATIC_CACHE);
            const offline = await cache.match(OFFLINE_URL);
            if (isPublicResponse(offline, true)) {
              return offline;
            }
          } catch {
            // Cache storage may be unavailable; never fall back to a user page.
          }
          return new Response("offline", {
            status: 503,
            statusText: "offline",
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "no-store",
            },
          });
        }
      })()
    );
    return;
  }

  // Only known public assets are shared. Private paths with an asset extension,
  // image optimization, and explicitly authenticated requests are not cached.
  if (
    isCacheableStatic(url) &&
    request.cache !== "no-store" &&
    request.cache !== "no-cache" &&
    !request.headers.has("authorization")
  ) {
    event.respondWith(
      (async () => {
        let cache;
        try {
          cache = await caches.open(STATIC_CACHE);
          const cached = await cache.match(request);
          if (isPublicResponse(cached)) {
            return cached;
          }
          if (cached) {
            await cache.delete(request);
          }
        } catch {
          // Disabled or failed CacheStorage must not block an online asset.
          cache = null;
        }
        let fresh;
        try {
          fresh = await fetch(request, { credentials: "omit" });
        } catch {
          // A protection redirect may fail CORS before exposing a response.
          // The original request is still uncached, and a real offline failure
          // continues to reject if this second network attempt also fails.
          return fetch(request, { cache: "no-store" });
        }
        if (needsOriginalCredentials(fresh)) {
          // Deployment protection can require the browser's session even for
          // scripts. Keep that response out of the shared cache, regardless of
          // its MIME type or cache headers, and preserve the original request.
          return fetch(request, { cache: "no-store" });
        }
        if (cache && isPublicResponse(fresh)) {
          await cache.put(request, fresh.clone()).catch(() => {
            // A storage limit must not prevent an online asset from loading.
          });
        }
        return fresh;
      })()
    );
  }
});
