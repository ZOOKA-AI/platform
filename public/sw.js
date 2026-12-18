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
// Refresh the installed shell when the public offline page changes.
// Offline SHA-256 be438599f2f76d19e591b263da895ebc277bb96f67680c61ae413486c17ac682
const OFFLINE_URL = "/offline.html";
const PUBLIC_FETCH_TIMEOUT_MS = 3000;
const CACHE_TIMEOUT_MS = 500;
const PRECACHE_TIMEOUT_MS = 4000;

// An optional public/cache operation must not hold the page or a worker update
// open indefinitely. Abort our network attempt, never the caller's signal.
// CacheStorage itself cannot be canceled: a public write already started may
// finish later even though this deadline stops waiting for it.
async function withDeadline(work, milliseconds, originalSignal) {
  if (originalSignal?.aborted) {
    throw originalSignal.reason;
  }
  const controller = new AbortController();
  let timer;
  let cancel;
  const aborted = new Promise((_, reject) => {
    const stop = (reason) => {
      controller.abort(reason);
      reject(reason);
    };
    cancel = () => stop(originalSignal.reason);
    originalSignal?.addEventListener("abort", cancel, { once: true });
    timer = setTimeout(
      () =>
        stop(
          new DOMException(
            "Optional service worker work timed out",
            "TimeoutError"
          )
        ),
      milliseconds
    );
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return work(controller.signal);
      }),
      aborted,
    ]);
  } finally {
    clearTimeout(timer);
    originalSignal?.removeEventListener("abort", cancel);
  }
}

function fetchPublic(request, offlineShell = false) {
  return withDeadline(
    async (signal) => {
      const response = await fetch(request, { credentials: "omit", signal });
      signal.throwIfAborted();
      if (isPublicResponse(response, offlineShell)) {
        // fetch() resolves at headers. Include the body so a stalled stream cannot
        // hold Cache.put or a JavaScript resource open after that point.
        // This buffers the public body (including the original tee); the budget
        // bounds time, not bytes, and large assets temporarily use more memory.
        await response.clone().arrayBuffer();
        signal.throwIfAborted();
      }
      return response;
    },
    PUBLIC_FETCH_TIMEOUT_MS,
    request.signal
  );
}

function fetchOriginal(request) {
  request.signal.throwIfAborted();
  return fetch(request, { cache: "no-store" });
}

// Assets needed for an offline shell. Kept minimal on purpose.
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      // Public files must not inherit a signed-in session or a redirect to a
      // personalized page. A missing shell must not leave the old worker active.
      try {
        await withDeadline(async (signal) => {
          const cache = await caches.open(STATIC_CACHE);
          signal.throwIfAborted();
          await Promise.allSettled(
            PRECACHE.map(async (url) => {
              const response = await fetchPublic(
                new Request(url, {
                  cache: "no-store",
                  credentials: "omit",
                  signal,
                }),
                url === OFFLINE_URL
              );
              signal.throwIfAborted();
              if (isPublicResponse(response, url === OFFLINE_URL)) {
                await cache.put(url, response);
              }
            })
          );
        }, PRECACHE_TIMEOUT_MS);
      } catch {
        // Offline navigation can still return an uncached generic 503.
      }
      await self.skipWaiting();
    })()
  );
});

// Earlier workers kept page caches that could hold one person's pages. They are never read, and
// they are deleted: within the activate deadline, when this worker starts, and at most every 30 s
// while it serves requests, so a large one cannot stay on disk until the next version. Retries run
// in the background, one at a time, and never delay a response or an activation.
const LEGACY_RETRY_MS = 30_000;
let legacyCleanup = null;
let lastLegacyRetry = 0;

async function deleteLegacyCaches(signal) {
  const keys = await caches.keys();
  signal?.throwIfAborted();
  const stale = keys.filter(
    (key) => /^zooka-v\d+-(?:pages|static)$/.test(key) && key !== STATIC_CACHE
  );
  await Promise.all(stale.map((key) => caches.delete(key)));
}

function retryLegacyCleanup() {
  if (legacyCleanup) {
    return;
  }
  legacyCleanup = deleteLegacyCaches()
    .catch(() => undefined)
    .finally(() => {
      legacyCleanup = null;
    });
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await withDeadline(deleteLegacyCaches, CACHE_TIMEOUT_MS);
      } catch {
        // Take over with the safe handler even if cleanup cannot finish in time; the fetch
        // handler keeps retrying it in the background. Old caches are never consulted.
      }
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
  if (Date.now() - lastLegacyRetry >= LEGACY_RETRY_MS) {
    lastLegacyRetry = Date.now();
    retryLegacyCleanup();
  }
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
            const offline = await withDeadline(
              async (signal) => {
                const cache = await caches.open(STATIC_CACHE);
                signal.throwIfAborted();
                const cached = await cache.match(OFFLINE_URL);
                signal.throwIfAborted();
                return cached;
              },
              CACHE_TIMEOUT_MS,
              request.signal
            );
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
          const result = await withDeadline(
            async (signal) => {
              const opened = await caches.open(STATIC_CACHE);
              signal.throwIfAborted();
              const cached = await opened.match(request);
              signal.throwIfAborted();
              if (cached && !isPublicResponse(cached)) {
                await opened.delete(request);
                signal.throwIfAborted();
              }
              return { cache: opened, cached };
            },
            CACHE_TIMEOUT_MS,
            request.signal
          );
          cache = result.cache;
          const cached = result.cached;
          if (isPublicResponse(cached)) {
            return cached;
          }
        } catch {
          // Disabled or failed CacheStorage must not block an online asset.
          cache = null;
        }
        let fresh;
        try {
          fresh = await fetchPublic(request);
        } catch {
          // A protection redirect may fail CORS or exhaust the public budget.
          // The original request is still uncached, and a real offline failure
          // continues to reject if this second network attempt also fails.
          return fetchOriginal(request);
        }
        if (needsOriginalCredentials(fresh)) {
          // Deployment protection can require the browser's session even for
          // scripts. Keep that response out of the shared cache, regardless of
          // its MIME type or cache headers, and preserve the original request.
          return fetchOriginal(request);
        }
        if (cache && isPublicResponse(fresh)) {
          event.waitUntil(
            withDeadline(
              () => cache.put(request, fresh.clone()),
              CACHE_TIMEOUT_MS
            ).catch(() => {
              // Storage is optional; a usable network response returns now.
            })
          );
        }
        return fresh;
      })()
    );
  }
});

// A worker that the browser restarts retries the cleanup too.
retryLegacyCleanup();

// Web Push is user-visible only. Never parse or echo a payload on a lock screen.
// Repeated deliveries replace the same alert without buzzing a second time.
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .catch(() => []);
      const foreground = windows.some(
        (client) => client.focused && client.visibilityState === "visible"
      );
      const ar = self.navigator?.language?.startsWith("ar");
      await self.registration.showNotification("ZOOKA", {
        body: ar
          ? "اكتمل الرد. افتح زوكا للاطلاع عليه."
          : "Your reply is ready. Open Zooka to view it.",
        icon: "/icons/icon-192.png",
        tag: "zooka-reply",
        renotify: false,
        silent: foreground,
      });
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  if (event.notification.tag !== "zooka-reply") {
    return;
  }
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const existing = windows.find(
        (client) => new URL(client.url).origin === self.location.origin
      );
      if (existing) {
        await existing.focus();
      } else {
        await self.clients.openWindow("/workspace/home");
      }
    })()
  );
});
