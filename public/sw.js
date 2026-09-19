const CACHE_NAME = 'arugen-os-v1';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/script.js',
  '/manifest.json',
  '/icons/dashboard.svg',
  '/icons/files.svg',
  '/icons/docker.svg',
  '/icons/network.svg',
  '/icons/pihole.svg',
  '/icons/firewall.svg',
  '/icons/querylog.svg',
  '/icons/diagnostic.svg',
  '/icons/terminal.svg',
  '/icons/settings.svg',
  '/icons/logout.svg',
  '/icons/refresh.svg',
  '/icons/connect.svg',
  '/icons/disconnect.svg',
  '/icons/chevron-right.svg',
  '/icons/menu.svg',
  '/icons/close.svg',
  '/icons/upload.svg',
  '/icons/download.svg',
  '/icons/folder.svg',
  '/icons/delete.svg',
  '/icons/edit.svg',
  '/icons/plus.svg',
  '/icons/check.svg',
  '/icons/x.svg',
  '/icons/clock.svg',
  '/icons/cpu.svg',
  '/icons/ram.svg',
  '/icons/storage.svg',
  '/icons/hostname.svg',
  '/icons/uptime.svg',
  '/icons/warning.svg',
  '/icons/info.svg',
  '/icons/search.svg',
  '/icons/filter.svg',
  '/icons/expand.svg',
  '/icons/collapse.svg',
  '/icons/shield.svg',
  '/icons/timer.svg',
  '/icons/gravity.svg',
  '/icons/dns.svg',
  '/icons/blocked.svg',
  '/icons/allowed.svg',
  '/icons/clients.svg',
  '/icons/reboot.svg',
  '/icons/lock.svg',
  '/icons/eye.svg',
  '/icons/eye-off.svg',
  '/icons/copy.svg',
  '/icons/bell.svg',
  '/icons/bell-off.svg',
  '/icons/play.svg',
  '/icons/pause.svg',
  '/icons/stop.svg',
  '/icons/restart.svg',
  '/icons/spinner.svg',
  '/icons/home.svg',
  '/icons/chevron-down.svg',
  '/icons/chevron-up.svg',
  '/icons/moon.svg',
  '/icons/sun.svg',
  '/icons/save.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  
  // Only cache GET requests
  if (event.request.method !== 'GET') return;
  
  // Skip API calls and WebSocket
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/terminal')) {
    return;
  }
  
  // Skip Chart.js CDN
  if (url.hostname === 'cdn.jsdelivr.net') return;
  
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) {
        // Stale-while-revalidate: serve cached, update in background
        event.waitUntil(
          fetch(event.request).then(response => {
            if (response.ok) {
              caches.open(CACHE_NAME).then(cache => cache.put(event.request, response.clone()));
            }
          }).catch(() => {})
        );
        return cached;
      }
      
      return fetch(event.request).then(response => {
        if (!response.ok) return response;
        const responseClone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseClone));
        return response;
      }).catch(() => {
        // Offline fallback for navigation requests
        if (event.request.mode === 'navigate') {
          return caches.match('/index.html');
        }
        return new Response('Offline', { status: 503 });
      });
    })
  );
});

// Background sync for offline actions (future enhancement)
self.addEventListener('sync', event => {
  if (event.tag === 'sync-actions') {
    event.waitUntil(syncActions());
  }
});

async function syncActions() {
  // Placeholder for offline action queue
  console.log('Background sync triggered');
}