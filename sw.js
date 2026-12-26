/**
 * Study Hub Service Worker (v0.5.0)
 * Caches app shell assets for offline PWA use while keeping GitHub API calls strictly network-only.
 */

const CACHE_NAME = "study-hub-shell-v0.5.0";
const LIBRARY_CACHE = "study-hub-library-v0.5.0";

const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/icon-192.svg",
  "./assets/icon-512.svg",
  "./ui/app-identity.js",
  "./ui/theme-colors.css",
  "./ui/responsive-layout.css",
  "./ui/print-export.css",
  "./ui/i18n/index.js",
  "./ui/i18n/en.js",
  "./ui/i18n/zh-Hans.js",
  "./ui/i18n/zh-Hant.js",
  "./styles/app.css",
  "./core/storage.js",
  "./core/pin-guard.js",
  "./core/profiles.js",
  "./core/test-types.js",
  "./core/markdown-parser.js",
  "./core/grader.js",
  "./core/quiz-engine.js",
  "./core/exports.js",
  "./student/student-app.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        APP_SHELL_URLS.map((url) => cache.add(new Request(url, { cache: "reload" })))
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== LIBRARY_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never intercept or cache GitHub API requests (Admin writes/reads must always hit live GitHub)
  if (url.hostname === "api.github.com") {
    return;
  }

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first for shared library files (.md and .json inside /library/) so updates propagate immediately when online
  if (url.pathname.includes("/library/")) {
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(LIBRARY_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Stale-while-revalidate for app shell static files
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
