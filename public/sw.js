/* Only public files may be shared between signed-in accounts on this device.
 * Even "/" can contain a private chat. Never put a navigation or RSC response
 * in CacheStorage and never look up a requested document as an offline fallback.
 */
const STATIC_CACHE = "zooka-v2-static";
const LEGACY_CACHES = ["zooka-v1-pages", "zooka-v1-static"];
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png"];

function publicRequest(url, integrity = "") {
  return new Request(url, {
    mode: "same-origin",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    integrity,
  });
}

function mayStore(response, url) {
  if (
    response.status !== 200 ||
    response.type !== "basic" ||
    response.redirected ||
    response.url !== url.href
  )
    return false;

  const control = response.headers.get("cache-control") || "";
  if (
    !/(?:^|,)\s*public\s*(?:,|$)/i.test(control) ||
    /(?:^|,)\s*(?:no-store|no-cache|private)\b/i.test(control) ||
    response.headers.has("set-cookie")
  )
    return false;

  const vary = response.headers.get("vary");
  if (
    vary &&
    vary
      .split(",")
      .some(
        (field) =>
          !["accept-encoding", "accept"].includes(field.trim().toLowerCase())
      )
  )
    return false;

  const mime = (response.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (url.pathname === OFFLINE_URL) return mime === "text/html";
  if (url.pathname.endsWith(".js"))
    return ["application/javascript", "text/javascript"].includes(mime);
  if (url.pathname.endsWith(".css")) return mime === "text/css";
  if (/\.woff2?$/.test(url.pathname))
    return mime.startsWith("font/") || mime === "application/font-woff";
  return mime.startsWith("image/");
}

async function storePublicFile(cache, request) {
  const url = new URL(request.url);
  const response = await fetch(request);
  if (mayStore(response, url)) {
    // Storage pressure should never break a successful network response.
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      // Activate the privacy fix even if the preview is protected or storage is full.
      await Promise.allSettled(
        PRECACHE.map(async (path) => {
          const cache = await caches.open(STATIC_CACHE);
          await storePublicFile(
            cache,
            publicRequest(new URL(path, self.location.origin))
          );
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await Promise.all(LEGACY_CACHES.map((name) => caches.delete(name)));
      await self.clients.claim();
    })()
  );
});

function isPublicAsset(url) {
  // Only accept the deployment cache-buster used by Next/Vercel. Other query
  // values can carry personal identifiers or change what a handler returns.
  if (url.search && !/^\?dpl=dpl_[A-Za-z0-9]+$/.test(url.search)) return false;
  const path = url.pathname;
  if (/%(?:2e|2f|5c|25)/i.test(path)) return false;
  if (path === "/embed.js" || path === "/og-zooka.svg") return true;
  return /^(?:\/_next\/static\/|\/(?:icons|images|brand|fonts)\/).+\.(?:js|css|woff2?|png|jpe?g|webp|avif|svg|ico)$/i.test(
    path
  );
}

function isApplicationData(request, url) {
  return (
    url.pathname === "/api" ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/data/") ||
    url.searchParams.has("_rsc") ||
    request.headers.has("rsc") ||
    request.headers.has("next-url") ||
    [...request.headers.keys()].some((name) =>
      name.startsWith("next-router-")
    ) ||
    (request.headers.get("accept") || "")
      .toLowerCase()
      .includes("text/x-component")
  );
}

async function navigate(request) {
  try {
    // Keep the original account, locale and redirect semantics on the network.
    return await fetch(request, { cache: "no-store" });
  } catch {
    const url = new URL(OFFLINE_URL, self.location.origin);
    const cache = await caches.open(STATIC_CACHE).catch(() => null);
    const shell = await cache?.match(publicRequest(url)).catch(() => null);
    if (shell && mayStore(shell, url)) return shell;
    return new Response("لا يوجد اتصال بالإنترنت / You are offline.", {
      status: 503,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
}

async function loadAsset(request) {
  const url = new URL(request.url);
  const anonymous = publicRequest(url, request.integrity);
  const cache = await caches.open(STATIC_CACHE).catch(() => null);
  if (!cache) return fetch(request);
  const hit = await cache.match(anonymous).catch(() => null);
  if (hit && mayStore(hit, url)) return hit;
  // A protected preview may require its deployment cookie even for static files.
  // Retry that original request without storing any of its bytes.
  try {
    const fresh = await storePublicFile(cache, anonymous);
    if (mayStore(fresh, url) || request.credentials === "omit") return fresh;
  } catch (error) {
    if (request.credentials === "omit") throw error;
  }
  return fetch(request);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    isApplicationData(request, url)
  )
    return;

  if (request.mode === "navigate") {
    event.respondWith(navigate(request));
  } else if (
    isPublicAsset(url) &&
    !request.headers.has("authorization") &&
    !request.headers.has("range") &&
    !request.headers.has("x-api-key") &&
    !request.headers.has("x-agent-key") &&
    !["reload", "no-store"].includes(request.cache)
  ) {
    event.respondWith(loadAsset(request));
  }
});
