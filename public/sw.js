const CACHE_NAME = 'school-bus-pwa-v17';
const STATIC_ASSETS = ['/', '/login', '/find-route', '/track', '/history', '/install', '/admin', '/driver', '/parent', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Cache OpenStreetMap tiles (Stale-While-Revalidate)
  if (url.hostname.includes('openstreetmap.org') || url.hostname.includes('basemaps.cartocdn.com')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(event.request);
        const fetchPromise = fetch(event.request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(event.request, response.clone());
            }
            return response;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // Bỏ qua mọi API endpoint để dữ liệu tài khoản/snapshot/AI luôn đi thẳng tới Cloudflare Worker
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Bỏ qua các file tải về nhị phân lớn (APK) để trình duyệt tải trực tiếp mượt nhất
  if (url.pathname.startsWith('/downloads/') || url.pathname.endsWith('.apk')) {
    return;
  }

  // Network First for app routes & static assets
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok && !url.pathname.startsWith('/api')) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request).then((res) => res || caches.match('/login')))
    );
  }
});
