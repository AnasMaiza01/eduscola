/*
 * EduScola service worker. Emitted as /sw.js by the build (vite.config.ts stamps
 * a build id, so every deploy is a byte-different worker and browsers see an
 * update). Plain JavaScript on purpose: no bundler, no imports, nothing to break.
 *
 * WHAT IT CACHES — AND WHAT IT NEVER DOES
 *   cached     the offline page, and PUBLIC STATIC files of this origin: the
 *              content-hashed bundles under /assets, fonts, brand images, icons.
 *              They are the same bytes for every user of every school.
 *   never      anything under /api (the school's records, grades, payments,
 *              documents), anything cross-origin (the gateway is called on the
 *              apex origin), any non-GET, and the HTML document itself: index.html
 *              is always fetched, so nobody is ever served a stale application.
 * There is therefore no user data in Cache Storage and nothing to purge at
 * sign-out. Cache Storage is per ORIGIN, and each school has its own
 * ({school}.eduscola.net), so one school's cache is unreachable from another's.
 *
 * UPDATES: a new worker installs alongside the running one and WAITS. The page
 * shows "a new version is available"; the worker only takes over when the user
 * accepts (SKIP_WAITING) or when every tab of the app has been closed.
 */
const BUILD = '__BUILD_ID__';
const CACHE = 'eduscola-static-' + BUILD;
const OFFLINE_URL = '/offline.html';
// Everything the offline page needs to work with no network at all.
const PRECACHE = [OFFLINE_URL, '/offline.js', '/pwa/icon-192.png'];

// A response that arrived through a redirect cannot answer a navigation, so the
// precache stores a clean copy (a host that rewrites /offline.html → /offline
// would otherwise leave the offline page unusable exactly when it is needed).
async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(
    PRECACHE.map(async (url) => {
      const res = await fetch(url, { cache: 'reload' });
      if (!res.ok) throw new Error('precache failed: ' + url);
      const clean = res.redirected ? new Response(await res.blob(), { status: 200, headers: res.headers }) : res;
      await cache.put(url, clean);
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('eduscola-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const IMMUTABLE = /^\/assets\//;
const STATIC = /^\/(fonts|brand|pwa)\//;

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  // Only a complete, same-origin 200: never an error page, a redirect or a partial body.
  if (res.ok && res.status === 200 && res.type === 'basic') cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then((res) => {
      if (res.ok && res.status === 200 && res.type === 'basic') cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || fresh;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    // Network only; the offline page when there is no network. The app's own HTML is never cached.
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL, { cacheName: CACHE })));
    return;
  }
  if (url.pathname === '/offline.js') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.js', { cacheName: CACHE })));
    return;
  }
  if (IMMUTABLE.test(url.pathname)) return void event.respondWith(cacheFirst(request));
  if (STATIC.test(url.pathname)) return void event.respondWith(staleWhileRevalidate(request));
});

// ── Push ─────────────────────────────────────────────────────────────────────
// The payload is generic by design (the school's name, where to go): the server
// never pushes the content of a notification. The sentence is worded here, in
// the device's language.
const GENERIC = {
  fr: { notification: 'Vous avez une nouvelle notification.', test: 'Les notifications fonctionnent sur cet appareil.' },
  en: { notification: 'You have a new notification.', test: 'Notifications are working on this device.' },
};

/** Root-relative paths only: a push must never be able to open another site. */
function safePath(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/dashboard';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  const lang = (self.navigator.language || 'fr').toLowerCase().startsWith('en') ? 'en' : 'fr';
  const tag = typeof data.tag === 'string' ? data.tag : 'notification';
  const body = typeof data.body === 'string' && data.body ? data.body : GENERIC[lang][tag] || GENERIC[lang].notification;
  event.waitUntil(
    self.registration.showNotification(typeof data.title === 'string' && data.title ? data.title : 'EduScola', {
      body,
      tag,
      renotify: true,
      icon: '/api/tenants/app-icon/icon-192.png',
      badge: '/pwa/badge-96.png',
      data: { url: safePath(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) return open.focus().then((w) => (w && 'navigate' in w ? w.navigate(target) : undefined));
      return self.clients.openWindow(target);
    }),
  );
});

// The browser rotated the subscription: only a signed-in page can register the
// new one (the worker holds no credentials), so ask any open page to do it. A
// page that opens later re-syncs on its own (pwa/push.ts → syncPushSubscription).
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windows) => windows.forEach((w) => w.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' }))),
  );
});
