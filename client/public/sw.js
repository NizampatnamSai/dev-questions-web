/* The app's one service worker: offline loading + push notifications.
 *
 * A site gets one service worker per scope, so this file also loads the
 * Firebase messaging worker (firebase-messaging-sw.js) instead of registering
 * it separately — registering either one replaces the other.
 *
 * Offline:
 *  - Install precaches the build (the list in sw-precache.js, written by the
 *    vite build), so every page's code is on the device, not just pages
 *    already visited.
 *  - Page loads are network-first, falling back to the cached index.html.
 *  - Built assets (/assets/*, content-hashed) are cache-first.
 *  - General Awareness images (page thumbnails, extracted images, record
 *    images) are cached cache-first, keyed without their ?t= token, so they
 *    show offline. PDFs and JSON data are stored by the app in IndexedDB.
 */

self.__PRECACHE = [];
self.__BUILD = "dev";
try { importScripts("/sw-precache.js"); } catch (e) { /* dev server: no build list */ }

// Push notifications. If the Firebase scripts can't load (offline at install),
// offline loading still works; notifications return on the next update.
try { importScripts("/firebase-messaging-sw.js"); } catch (e) { /* see above */ }

const SHELL = `shell-${self.__BUILD}`;
const MEDIA = "ga-media-v1";
const STATIC = "static-v1";
const NAV_TIMEOUT_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    const urls = ["/", "/index.html", ...self.__PRECACHE];
    // One file failing must not abort the install.
    await Promise.all(urls.map((u) => cache.add(new Request(u, { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith("shell-") && n !== SHELL).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const GA_MEDIA = /\/api\/ga\/(images\/[^/]+|records\/[^/]+\/image|pdfs\/[^/]+\/pages\/\d+\/(thumb|image))$/;

function mediaKey(url) {
  const u = new URL(url);
  u.searchParams.delete("t");
  return u.toString();
}

async function cacheFirst(cacheName, request, key) {
  const cache = await caches.open(cacheName);
  // ignoreVary: a precached file was fetched without the Origin header that
  // a module import sends; with "Vary: Origin" it would never match.
  const hit = await cache.match(key || request, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === "opaque") cache.put(key || request, res.clone()).catch(() => {});
  return res;
}

async function navigate(request) {
  try {
    const res = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NAV_TIMEOUT_MS)),
    ]);
    if (res.ok) {
      const cache = await caches.open(SHELL);
      cache.put("/index.html", res.clone()).catch(() => {});
    }
    return res;
  } catch (e) {
    const cached = (await caches.match("/index.html", { ignoreVary: true })) || (await caches.match("/", { ignoreVary: true }));
    if (cached) return cached;
    throw e;
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request, { ignoreVary: true });
  const fresh = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  });
  if (hit) { fresh.catch(() => {}); return hit; }
  return fresh;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (req.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith(navigate(req));
    return;
  }
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith("/assets/")) {
      event.respondWith(cacheFirst(SHELL, req));
      return;
    }
    if (/\.(png|ico|svg|webp|jpg|json|webmanifest)$/.test(url.pathname) && !url.pathname.startsWith("/api/")) {
      event.respondWith(staleWhileRevalidate(req));
    }
    // Same-origin /api/* (dev proxy) falls through to the GA check below.
  }
  if (GA_MEDIA.test(url.pathname)) {
    event.respondWith(cacheFirst(MEDIA, req, mediaKey(req.url)));
  }
});
