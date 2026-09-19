/* ================== APP STORE ================== */
const APP_CATALOG = [
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    description: 'Media server untuk streaming film, TV, dan musik ke perangkat apa saja.',
    icon: 'icons/docker.svg',
    category: 'Media',
    image: 'jellyfin/jellyfin:latest',
    version: '10.10.x',
    ports: ['8096:8096/tcp'],
    volumes: ['/config:/config', '/media:/media'],
    environment: [],
    requirements: { minRam: '1GB', arch: ['amd64', 'arm64'] }
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud',
    description: 'Platform kolaborasi self-hosted: file, kalender, kontak, dan lebih banyak.',
    icon: 'icons/docker.svg',
    category: 'Productivity',
    image: 'nextcloud:latest',
    version: '29.x',
    ports: ['8080:80/tcp'],
    volumes: ['/data:/var/www/html/data', '/config:/var/www/html/config'],
    environment: ['MYSQL_HOST=db', 'MYSQL_DATABASE=nextcloud'],
    requirements: { minRam: '2GB', arch: ['amd64', 'arm64'] }
  },
  {
    id: 'homeassistant',
    name: 'Home Assistant',
    description: 'Otomatisasi rumah terbuka yang mengutamakan privasi dan kontrol lokal.',
    icon: 'icons/docker.svg',
    category: 'IoT',
    image: 'ghcr.io/home-assistant/home-assistant:stable',
    version: '2024.x',
    ports: ['8123:8123/tcp'],
    volumes: ['/config:/config'],
    environment: ['TZ=Asia/Jakarta'],
    requirements: { minRam: '1GB', arch: ['amd64', 'arm64'] }
  },
  {
    id: 'portainer',
    name: 'Portainer',
    description: 'Manajemen Docker visual yang mudah untuk container, images, networks, dan volumes.',
    icon: 'icons/docker.svg',
    category: 'Tools',
    image: 'portainer/portainer-ce:latest',
    version: '2.21.x',
    ports: ['9000:9000/tcp', '9443:9443/tcp'],
    volumes: ['/var/run/docker.sock:/var/run/docker.sock', '/data:/data'],
    environment: [],
    requirements: { minRam: '512MB', arch: ['amd64', 'arm64'] }
  },
  {
    id: 'filebrowser',
    name: 'File Browser',
    description: 'Antarmuka web untuk mengelola file di server — upload, download, edit, share.',
    icon: 'icons/files.svg',
    category: 'Tools',
    image: 'filebrowser/filebrowser:latest',
    version: '2.29.x',
    ports: ['8081:80/tcp'],
    volumes: ['/srv:/srv', '/config:/config', '/etc:/etc'],
    environment: [],
    requirements: { minRam: '128MB', arch: ['amd64', 'arm64'] }
  },
  {
    id: 'nginxproxymanager',
    name: 'Nginx Proxy Manager',
    description: 'Reverse proxy dengan UI yang mudah untuk SSL, domain, dan access control.',
    icon: 'icons/network.svg',
    category: 'Network',
    image: 'jc21/nginx-proxy-manager:latest',
    version: '2.11.x',
    ports: ['80:80/tcp', '443:443/tcp', '81:81/tcp'],
    volumes: ['/data:/data', '/letsencrypt:/etc/letsencrypt'],
    environment: [],
    requirements: { minRam: '128MB', arch: ['amd64', 'arm64'] }
  },
  {
    id: 'adguardhome',
    name: 'AdGuard Home',
    description: 'DNS sinkhole network-wide untuk blokir iklan & tracker — alternatif Pi-hole.',
    icon: 'icons/shield.svg',
    category: 'Network',
    image: 'adguard/adguardhome:latest',
    version: '0.107.x',
    ports: ['53:53/tcp', '53:53/udp', '3000:3000/tcp', '853:853/tcp'],
    volumes: ['/work:/opt/adguardhome/work', '/conf:/opt/adguardhome/conf'],
    environment: [],
    requirements: { minRam: '256MB', arch: ['amd64', 'arm64'] }
  }
];

async function loadAppStore() {
  const grid = $('appStoreGrid');
  if (!grid) return;
  grid.innerHTML = '';
  
  for (const app of APP_CATALOG) {
    const card = document.createElement('div');
    card.className = 'card app-store-card';
    card.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding:16px;min-width:0';
    card.innerHTML = `
      <div style="display:flex;align-items:flex-start;gap:12px">
        <img src="${app.icon}" alt="" class="h3-icon" style="width:48px;height:48px;flex-shrink:0">
        <div style="flex:1;min-width:0">
          <h4 style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(app.name)}</h4>
          <span class="badge" style="font-size:10px">${esc(app.category)}</span>
        </div>
      </div>
      <p class="muted" style="font-size:12px;line-height:1.5;flex:1">${esc(app.description)}</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:auto">
        <span class="muted" style="font-size:11px">Image: ${esc(app.image)}</span>
        <span class="muted" style="font-size:11px">Ports: ${app.ports.join(', ')}</span>
      </div>
      <button class="btn btn-cyan" onclick="installApp('${app.id}')" style="width:100%">
        <img src="icons/plus.svg" alt="" class="btn-icon"> Install
      </button>
    `;
    grid.appendChild(card);
  }
}

async function installApp(appId) {
  const app = APP_CATALOG.find(a => a.id === appId);
  if (!app) return toast('Aplikasi tidak ditemukan');
  
  const btn = event.target.closest('button');
  setLoading(btn, true);
  
  try {
    const containerName = 'arugen-' + app.id;
    const portBinding = app.ports[0]?.split(':')[0] || null;
    const volumePath = app.volumes[0]?.split(':')[1] || null;
    
    const r = await api('/api/apps/install', {
      method: 'POST',
      body: JSON.stringify({
        imageName: app.image,
        containerName,
        portBinding: portBinding ? parseInt(portBinding, 10) : null,
        volumePath
      })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ ' + d.message);
    loadContainers();
  } catch (e) {
    toast('❌ ' + e.message);
  } finally {
    setLoading(btn, false);
  }
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":"'"}[c])); }

window.loadAppStore = loadAppStore;
window.installApp = installApp;