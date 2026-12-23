const CACHE_NAME = 'tbc-app-v74';
const ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/theme.js',
  '/auth.js',
  '/home-layout.js',
  '/tbc-logo-clear.png',
  '/tbc-logo-clear-mark.png',
  '/app-icon.png',
  '/app-icon-519.png',
  '/manifest.json',
  // Critical shared files for offline repeat loads (perf/first-load)
  '/home-logo.css',
  '/home-logo.js',
  '/img-fallback.css',
  '/img-fallback.js',
  '/comms.css',
  '/comms.js',
  '/list-state.css',
  '/list-state.js',
  '/form-feedback.css',
  '/form-feedback.js',
  '/mobile-polish.css',
  '/older-user.css',
  '/nav-back.js',
  '/site-footer.js',
  '/fonts/outfit.css',
  '/fonts/outfit-latin.woff',
  '/calendar.html',
  '/events.html',
  '/soul-winning.html',
  '/soul-winning-app.js',
  '/soul-research-display.js',
  '/soul-map.js',
  '/soul-houses.js',
  '/soul-streets.js',
  '/soul-people.js',
  '/soul-coverage.js',
  '/soul-outings.js',
  '/soul-map-config.js',
  '/soul-map-styles/light.json',
  '/soul-map-styles/dark.json',
  '/vendor/maplibre-gl/maplibre-gl.js',
  '/vendor/maplibre-gl/maplibre-gl.css',
  '/vendor/pmtiles/pmtiles.js'
];

const SKIP_CACHE = [
  '/login.html',
  '/signup.html',
  '/auth.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Never intercept Firebase or Google auth requests
  if (url.hostname.includes('firebase') ||
      url.hostname.includes('googleapis') ||
      url.hostname.includes('gstatic') ||
      url.hostname.includes('identitytoolkit') ||
      url.hostname.includes('securetoken')) {
    return;
  }

  // Skip caching auth pages
  if (SKIP_CACHE.some((p) => url.pathname === p || url.pathname.endsWith(p))) {
    return;
  }

  if (url.origin !== location.origin) return;

  // Never cache API responses (e.g. /api/public-events): always go to the network so an
  // event that is no longer public cannot be served from an old cached response.
  if (url.pathname.indexOf('/api/') === 0) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
