const CACHE_NAME = "vwuai-shell-v4";
const APP_FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./Assets/icons/vwuai.svg",
  "./CSS/main.css",
  "./CSS/layout.css",
  "./CSS/chat.css",
  "./CSS/components.css",
  "./CSS/responsive.css",
  "./JS/app.js",
  "./JS/config.js",
  "./JS/router.js",
  "./JS/events.js",
  "./JS/AI/device-capability.js",
  "./JS/AI/model-catalog.js",
  "./JS/AI/runtime.js",
  "./JS/AI/inference-worker.js",
  "./JS/AI/gguf-runtime.js",
  "./JS/AI/gguf-inference-worker.js",
  "./JS/Storage/local-database.js",
  "./JS/Chat/chat-controller.js",
  "./JS/Chat/conversation-manager.js",
  "./JS/Chat/message-renderer.js",
  "./JS/Chat/streaming.js",
  "./Data/app-config.json",
  "./Data/model-catalog.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(APP_FILES.map((path) => new URL(path, self.registration.scope).href))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith("vwuai-shell-") && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === "navigate") {
          return caches.match(new URL("./index.html", self.registration.scope).href);
        }
        return Response.error();
      })
  );
});
