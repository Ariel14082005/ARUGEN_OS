const CACHE_NAME = 'arugen-os-v8';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/js/utils.js',
  '/js/api.js',
  '/js/dialog.js',
  '/js/nav.js',
  '/js/charts.js',
  '/js/theme-boot.js',
  '/js/sw-register.js',
  '/js/init.js',
  '/js/pages/dashboard.js',
  '/js/pages/files.js',
  '/js/pages/containers.js',
  '/js/pages/network.js',
  '/js/pages/pihole.js',
  '/js/pages/domains.js',
  '/js/pages/queries.js',
  '/js/pages/diagnostics.js',
  '/js/pages/terminal.js',
  '/js/pages/settings.js',
  '/js/pages/app-store.js',
  '/js/pages/backup.js',
  '/js/pages/storage.js',
  '/js/pages/updates.js',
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
  '/icons/querylog.svg',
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
  '/icons/save.svg',
  '/icons/store.svg',
  '/icons/users.svg'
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
    (async () => {
      // Network-first for navigations (HTML) so deployed JS/CSS are never stale.
      if (event.request.mode === 'navigate') {
        try {
          const fresh = await fetch(event.request);
          if (fresh.ok) {
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, fresh.clone()));
            return fresh;
          }
        } catch (_) { /* offline: fall through to cache */ }
        const cached = await caches.match('/index.html');
        if (cached) return cached;
        return new Response('Offline', { status: 503 });
      }
      const cached = await caches.match(event.request);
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
        return new Response('Offline', { status: 503 });
      });
    })()
  );
});

// NOTE: Tidak ada handler 'sync' / antrean aksi offline. Menurut policy keamanan
// (docs/ROADMAP, catatan keamanan), antrean mutasi offline untuk host-control
// (files/Docker/firewall/VLAN/Pi-hole/terminal/reboot) DILARANG karena stale
// replayed action berbahaya pada kontrol host. Hapus hanya scaffolding ini sudah
// cukup; jangan tambahkan 'sync'/'syncActions' untuk mutasi.