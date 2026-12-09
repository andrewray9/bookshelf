// Bookshelf service worker: offline app shell + cached cover images.
const SHELL = 'bk-shell-v1';
const IMG = 'bk-img-v1';
const FONT = 'bk-font-v1';
const MAX_IMAGES = 500;
const PRECACHE = ['./', 'index.html', 'manifest.json', 'assets/logo.jpg',
  'assets/owned.png', 'assets/want.png', 'assets/reading.png', 'assets/finished.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(SHELL)
      .then(c => Promise.allSettled(PRECACHE.map(u => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(k => k.startsWith('bk-shell-') && k !== SHELL)
        .map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_IMAGES; i++) await cache.delete(keys[i]);
}

// Cache-first: covers rarely change, so serve instantly from disk.
async function cacheFirst(req, name, limit) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) {
    cache.put(req, res.clone()).then(() => limit && trim(cache)).catch(() => {});
  }
  return res;
}

// Stale-while-revalidate: serve the saved copy now, refresh it in the background.
async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const net = fetch(req, { cache: 'no-cache' }).then(res => {
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()).catch(() => {});
    return res;
  }).catch(() => null);
  return hit || (await net) || Response.error();
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.searchParams.has('_v')) return; // version checks always go to the network

  // Page loads: network first (so updates arrive), saved copy when offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req.url, { cache: 'no-cache' }).then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put('index.html', copy)).catch(() => {}); }
        return res;
      }).catch(async () => {
        const c = await caches.open(SHELL);
        return (await c.match(req, { ignoreSearch: true })) || (await c.match('index.html')) || (await c.match('./')) || Response.error();
      })
    );
    return;
  }

  // Our own files (icons, manifest, ...)
  if (url.origin === self.location.origin) {
    e.respondWith(staleWhileRevalidate(req, SHELL));
    return;
  }

  // Fonts
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(staleWhileRevalidate(req, FONT));
    return;
  }

  // Book covers and other images from any site
  if (req.destination === 'image') {
    e.respondWith(cacheFirst(req, IMG, true));
  }
  // Everything else (Supabase, Open Library search, ...) goes straight to the network.
});
