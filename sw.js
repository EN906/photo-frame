// Offline cache for the photo frame app. Bump CACHE when you change any file.
const CACHE = 'pframe-studio-luma-notice-1';
const ASSETS = [
  "./",
  "./index.html",
  "./privacy.html",
  "./licenses.html",
  "./manifest.webmanifest",
  "./manifest.en.webmanifest",
  "./fonts/fonts.css",
  "./vendor/exifr.full.umd.js",
  "./vendor/stackblur.min.js",
  "./vendor/pico.js",
  "./vendor/jpeg-decoder.js",
  "./vendor/zoomsr.js?v=3",
  "./vendor/zoomsr-x4.bin?v=2",
  "./vendor/depth.js?v=2",
  "./vendor/bokeh.js?v=2",
  "./vendor/glass.js?v=2",
  "./vendor/lang-en.js?v=3",
  "./vendor/facefinder",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./fonts/bebas-neue-latin-400-normal.woff2",
  "./fonts/ibm-plex-mono-latin-400-normal.woff2",
  "./fonts/ibm-plex-mono-latin-500-normal.woff2",
  "./fonts/montserrat-latin-400-normal.woff2",
  "./fonts/montserrat-latin-500-normal.woff2",
  "./fonts/montserrat-latin-600-normal.woff2",
  "./fonts/montserrat-latin-700-normal.woff2",
  "./fonts/montserrat-latin-800-normal.woff2",
  "./fonts/playfair-display-latin-400-normal.woff2",
  "./fonts/playfair-display-latin-600-normal.woff2",
  "./fonts/playfair-display-latin-700-normal.woff2",
  "./fonts/playfair-display-latin-800-normal.woff2"
];

self.addEventListener('install', (e) => {
  // A previously cached index.html can outlive the worker that installed it.
  // Fetch a consistent shell for this version before taking over existing tabs.
  const assets = ASSETS.map((path) => new Request(new URL(path, self.location.href), { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(assets)).then(() => self.skipWaiting()));
});

// Photos shared into the installed app (share_target in manifest.webmanifest) wait here until the page,
// opened at ./?shared=<id>, reads and removes them. The name must match SHARE_BOX in index.html.
const SHARE_BOX = 'pframe-share';

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pframe-') && k !== CACHE && k !== SHARE_BOX).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function takeShare(req) {
  const open = (query) => Response.redirect(new URL('./' + query, self.location).href, 303);
  try {
    const form = await req.formData();
    const files = form.getAll('photos').filter((f) => f && typeof f === 'object' && f.size > 0).slice(0, 30);
    if (!files.length) return open('?shared=failed');
    const id = Date.now().toString(36);
    const box = await caches.open(SHARE_BOX);
    await Promise.all(files.map((f, i) => box.put(new URL('./shared/' + id + '/' + i, self.location).href, new Response(f, {
      headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || ''), 'X-Time': String(f.lastModified || 0) },
    }))));
    return open('?shared=' + id);
  } catch (err) {
    return open('?shared=failed');
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/share-target')) {
    e.respondWith(takeShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // The depth model is big and fetched only when 散景 is used; the page keeps it in a cache of its own.
  if (url.pathname.endsWith('/vendor/depth-s.bin')) return;
  if (req.mode === 'navigate') {
    // Fresh page when online, cached page when offline. Only the app's own page becomes the offline copy:
    // opening another file of the site (the APK, the sitemap, a picture) must not replace it.
    const path = new URL(req.url).pathname;
    const isApp = path.endsWith('/') || path.endsWith('/index.html');
    e.respondWith(
      fetch(req, isApp ? { cache: 'no-cache' } : {})
        .then((res) => {
          if (isApp && res.ok && (res.headers.get('content-type') || '').includes('text/html')) {
            const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.open(CACHE).then((c) => c.match(isApp ? './index.html' : req, { ignoreSearch: true }).then((r) => r || c.match('./index.html')).then((r) => r || c.match('./'))))
    );
    return;
  }
  e.respondWith(
    caches.open(CACHE).then(c=>c.match(req)).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }))
  );
});
