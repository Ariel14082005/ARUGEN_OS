/* ================== UTIL & AUTH ================== */
const $ = id => document.getElementById(id);
const fmt = n => Number(n || 0).toLocaleString('id');
const nowSec = () => Math.floor(Date.now() / 1000);
let AT = localStorage.getItem('at'), RT = localStorage.getItem('rt');
let chart = null, sysChart = null, tailIds = new Set(), timers = {}, termWs = null;

/* ================== THEME & OFFLINE ================== */
function initTheme() {
  const saved = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcon(saved);
}
function updateThemeIcon(theme) {
  const icon = $('themeIcon');
  if (icon) icon.src = theme === 'dark' ? 'icons/moon.svg' : 'icons/sun.svg';
}
function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  updateThemeIcon(next);
}
$('themeToggle')?.addEventListener('click', toggleTheme);

/* ================== OFFLINE DETECTION ================== */
let wasOnline = navigator.onLine;
function updateOnlineStatus() {
  const indicator = $('offlineIndicator');
  if (!indicator) return;
  if (navigator.onLine) {
    indicator.classList.remove('show');
    if (!wasOnline) toast('🔌 Koneksi pulih');
  } else {
    indicator.classList.add('show');
    toast('⚠️ Offline - mode terbatas');
  }
  wasOnline = navigator.onLine;
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);

/* ================== API CACHING ================== */
const apiCache = new Map();
const CACHE_TTL = 5000;
async function apiCached(path, options = {}, ttl = CACHE_TTL) {
  const key = path + JSON.stringify(options);
  const cached = apiCache.get(key);
  if (cached && Date.now() - cached.time < ttl) return cached.data.clone();
  const response = await api(path, options);
  const data = await response.clone().json().catch(() => null);
  if (response.ok && data) apiCache.set(key, { data: response.clone(), time: Date.now() });
  return response;
}
function clearCache(pattern) {
  for (const key of apiCache.keys()) {
    if (key.includes(pattern)) apiCache.delete(key);
  }
}

/* ================== LOADING HELPERS ================== */
function setLoading(btn, loading) {
  if (!btn) return;
  btn.classList.toggle('loading', loading);
  btn.disabled = loading;
  const icon = btn.querySelector('.spinner');
  if (icon) icon.style.display = loading ? 'inline-block' : 'none';
}
function showSkeleton(container, count = 4, type = 'card') {
  if (!container) return;
  const skeletons = Array(count).fill(0).map(() => {
    const div = document.createElement('div');
    div.className = 'skeleton ' + (type === 'stat' ? 'skeleton-stat' : type === 'text' ? 'skeleton-text' : 'skeleton-card');
    return div.outerHTML;
  }).join('');
  container.innerHTML = skeletons;
}

/* ================== ERROR BOUNDARY ================== */
function safeAsync(fn, fallback) {
  return async (...args) => {
    try { return await fn(...args); }
    catch (e) { console.error(e); if (fallback) fallback(e); return null; }
  };
}
window.addEventListener('error', e => { console.error('Global error:', e.error); });
window.addEventListener('unhandledrejection', e => { console.error('Unhandled rejection:', e.reason); });

/* ================== KEYBOARD SHORTCUTS ================== */
const shortcuts = new Map([
  ['control+k', () => $('qFilter')?.focus()],
  ['control+1', () => go('dashboard')],
  ['control+2', () => go('files')],
  ['control+3', () => go('docker')],
  ['control+4', () => go('network')],
  ['control+5', () => go('pihole')],
  ['control+6', () => go('fw')],
  ['control+7', () => go('qlog')],
  ['control+8', () => go('diag')],
  ['control+9', () => go('terminal')],
  ['control+0', () => go('settings')],
  ['control+d', () => go('dashboard')],
  ['control+t', () => go('terminal')],
  ['control+p', () => go('pihole')],
  ['escape', () => { if (termWs) termDisconnect(); }]
]);
document.addEventListener('keydown', e => {
  const key = (e.ctrlKey ? 'control+' : '') + e.key.toLowerCase();
  if (shortcuts.has(key)) { e.preventDefault(); shortcuts.get(key)(); }
});

function toast(msg) {
  const t = $('toast');
  t.innerText = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3500);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => {
    if (c === '&') return '&';
    if (c === '<') return '<';
    if (c === '>') return '>';
    if (c === '"') return '"';
    return c;
  });
}

async function api(p, o = {}) {
  o.headers = o.headers || {};
  if (typeof o.body === 'string') o.headers['Content-Type'] = 'application/json';
  if (AT) o.headers['Authorization'] = 'Bearer ' + AT;
  let r = await fetch(p, o);
  if (r.status === 401 && RT) {
    const rr = await fetch('/api/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: RT })
    });
    if (rr.ok) {
      const d = await rr.json();
      AT = d.accessToken; RT = d.refreshToken;
      localStorage.setItem('at', AT); localStorage.setItem('rt', RT);
      o.headers['Authorization'] = 'Bearer ' + AT;
      r = await fetch(p, o);
    } else doLogout();
  }
  return r;
}
const ph = (p, o) => api('/api/ph/' + p, o);

async function phJ(p, o = {}) {
  const r = await ph(p, o);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof d.error === 'string' ? d.error : (d.error?.message || ('HTTP ' + r.status));
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return d;
}
const phErr = async r => {
  const d = await r.json().catch(() => ({}));
  return typeof d.error === 'string' ? d.error : (d.error?.message || ('HTTP ' + r.status));
}

async function phSetBlocking(enable, timer = 0) {
  const body = JSON.stringify({ blocking: !!enable, timer: Number(timer) || 0 });
  let r = await ph('dns/blocking', { method: 'PATCH', body });
  if (r.status === 405 || r.status === 404) r = await ph('dns/blocking', { method: 'POST', body });
  if (!r.ok) throw new Error(await phErr(r));
  return r.json().catch(() => ({}));
}
async function phGravity() {
  let r = await ph('action/gravity/update', { method: 'POST' });
  if (r.status === 404 || r.status === 405) r = await ph('action/gravity', { method: 'POST' });
  if (!r.ok) throw new Error(await phErr(r));
  return r.json().catch(() => ({}));
}

function doLogout() {
  AT = RT = null;
  localStorage.removeItem('at'); localStorage.removeItem('rt');
  Object.values(timers).forEach(clearInterval);
  if (termWs) { termWs.close(); termWs = null; }
  location.reload();
}
$('btnLogout').onclick = () => {
  api('/api/logout', { method: 'POST', body: JSON.stringify({ accessToken: AT, refreshToken: RT }) });
  doLogout();
};

$('loginForm').onsubmit = async e => {
  e.preventDefault();
  $('loginErr').innerText = '';
  const r = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: $('loginUser').value, password: $('loginPass').value })
  });
  const d = await r.json();
  if (!r.ok) { $('loginErr').innerText = d.error || 'Gagal'; return; }
  AT = d.accessToken; RT = d.refreshToken;
  localStorage.setItem('at', AT); localStorage.setItem('rt', RT);
  enter();
};
function enter() {
  $('loginOverlay').classList.add('hidden');
  $('shell').classList.remove('hidden');
  initTheme();
  go('dashboard');
  startGlobal();
}

/* ================== NAV & ROUTING ================== */
const META = {
  dashboard:  ['DASHBOARD',    'Ringkasan sistem (CPU, RAM, Storage, Network)'],
  files:      ['FILE MANAGER', 'Kelola file di /mnt/harddisk'],
  docker:     ['DOCKER & APPS', 'Container & install aplikasi'],
  network:    ['NETWORK & VLAN', 'Interface & VLAN management'],
  pihole:     ['PI-HOLE',      'DNS & ad-blocking control'],
  fw:         ['FIREWALL & DOMAINS', 'Blacklist / whitelist domain'],
  qlog:       ['QUERY LOG',    'Seluruh permintaan DNS'],
  diag:       ['UJI COBA',     'Diagnostik sistem'],
  terminal:   ['TERMINAL',     'Terminal sistem (WebSocket)'],
  settings:   ['PENGATURAN',   'Password, Pi-hole config, system info']
};

function go(page) {
  document.querySelectorAll('.page').forEach(x => x.classList.add('hidden'));
  document.querySelectorAll('.nav').forEach(n => n.classList.remove('active'));
  const pg = $('page-' + page);
  if (pg) pg.classList.remove('hidden');
  const nav = document.querySelector(`[data-p="${page}"]`);
  if (nav) nav.classList.add('active');
  const meta = META[page] || ['', ''];
  $('pgTitle').innerText = meta[0];
  $('pgSub').innerText = meta[1];

  Object.keys(timers).forEach(k => { clearInterval(timers[k]); delete timers[k]; });
  if (termWs && page !== 'terminal') { termWs.close(); termWs = null; updateTermUI(false); }

  if (page === 'dashboard')   { loadDashboard(); timers.dash = setInterval(loadDashboard, 5000); }
  if (page === 'files')       loadFiles();
  if (page === 'docker')      { loadContainers(); timers.dk = setInterval(loadContainers, 15000); }
  if (page === 'network')     { loadNetwork(); timers.net = setInterval(loadNetwork, 30000); }
  if (page === 'pihole')      { loadPihole(); loadPhApp(); timers.ph = setInterval(loadPihole, 10000); }
  if (page === 'fw')          loadDomains();
  if (page === 'qlog')        { loadQueries(); timers.q = setInterval(() => { if ($('qAuto').checked) loadQueries(); }, 10000); }
  if (page === 'diag')        runDiag();
  if (page === 'terminal')    termConnect();
  if (page === 'settings')    { loadSettings(); phHealth(); }
}
document.querySelectorAll('.nav').forEach(n => n.onclick = () => go(n.dataset.p));

function startGlobal() {
  setInterval(() => { $('clock').innerText = new Date().toLocaleTimeString('id-ID'); }, 1000);
  updateOnlineStatus();
}

/* ================== APP: PI-HOLE (status aplikasi) ================== */
const PHAPP_LBL = {
  NOT_INSTALLED: 'BELUM TERINSTAL', INSTALLING: 'MENGINSTAL', INSTALLED: 'TERINSTAL',
  RUNNING: 'AKTIF', DNS_ERROR: 'DNS ERROR', PORT_CONFLICT: 'PORT 53 DIPAKAI',
  SERVICE_ERROR: 'LAYANAN BERMASALAH', API_ERROR: 'API ERROR', UNKNOWN: 'TAK DIKETAHUI'
};
function phAppBadge(cls) {
  const b = $('appPhState');
  b.className = 'badge ' + (cls === 'RUNNING' ? 'on' : cls === 'INSTALLING' ? 'warn' : 'off');
  b.innerText = 'PI-HOLE: ' + (PHAPP_LBL[cls] || cls);
}
async function loadPhApp() {
  try {
    const r = await api('/api/apps/pihole/status').then(r => r.json()).catch(() => null);
    const st = $('appPhDetail'), q = $('appPhQ');
    if (!r?.status) {
      phAppBadge('UNKNOWN');
      st.innerText = 'Server tidak merespons status aplikasi.';
      q.innerText = '';
      return;
    }
    phAppBadge(r.status.code);
    st.innerText = r.status.detail || '';
    const s = r.snapshot || {}, qp = s.queries || {};
    q.innerText = ['Gravity: ' + fmt(s.gravity?.domains),
      'Blokir: ' + fmt(qp.blocked) + '/' + fmt(qp.total),
      'Blocking: ' + (s.blocking || '—')].join('  •  ');
    $('btnPhInstall').disabled = r.status.code === 'INSTALLING';
    $('btnPhInstall').innerText = r.status.code === 'INSTALLING' ? '⏳ Menginstal…' : '⚙️ Instal/Perbaiki';
  } catch (e) { console.warn(e); }
}
async function phAppAction(action) {
  const btn = { install: 'btnPhInstall' }[action];
  if (btn) {
    const el = $(btn);
    if (el && el.disabled) return;
    if (el) { setLoading(el, true); }
  }
  try {
    const d = await api('/api/apps/pihole/' + action, { method: 'POST' }).then(r => r.json().catch(() => ({})));
    if (!d?.success) { const x = new Error(d?.error || 'Gagal'); throw x; }
    toast('✅ Pi-hole: ' + (d.action ? d.action : 'proses selesai'));
  } catch (e) {
    toast('❌ Gagal: ' + e.message);
  } finally {
    if (btn && $(btn)) { setLoading($(btn), false); }
    setTimeout(loadPhApp, action === 'install' ? 2500 : 1200);
  }
}

/* ================== DASHBOARD ================== */
async function loadDashboard() {
  const container = $('page-dashboard');
  if (container && !container.dataset.loaded) showSkeleton(container.querySelector('.grid'), 8, 'card');
  try {
    const [sys, upt, health] = await Promise.all([
      api('/api/system').then(r => r.json()).catch(() => null),
      api('/api/system/uptime').then(r => r.json()).catch(() => null),
      api('/api/health').then(r => r.json()).catch(() => null)
    ]);
    if (container) container.dataset.loaded = '1';
    if (sys) {
      $('stCpu').innerText = (sys.cpu_load || 0) + '%';
      $('stRam').innerText = (sys.ram?.percentage || 0) + '%';
      $('stHost').innerText = sys.hostname || '—';
      const totalUsed = (sys.disks || []).reduce((a, d) => a + (parseFloat(d.used_gb) || 0), 0);
      const totalSize = (sys.disks || []).reduce((a, d) => a + (parseFloat(d.size_gb) || 0), 0);
      $('stStorage').innerText = totalSize > 0 ? Math.round((totalUsed / totalSize) * 100) + '%' : '—';
      $('stNet').innerText = (sys.network?.total_rx_tx || '—');
    }
    if (upt) $('stUptime').innerText = upt.uptime_human || upt.uptime_seconds + 's';
    if (health) {
      const hb = $('hostBadge');
      hb.innerText = 'Uptime: ' + (health.uptime || 0) + 's';
      hb.title = 'Node ' + health.node + ' | RAM ' + health.memory;
      if (health.apps?.pihole) phAppBadge(health.apps.pihole.status);
    }
    paintSysChart();
  } catch (e) { console.warn(e); }
}
function paintSysChart() {
  if (typeof Chart === 'undefined') return;
  if (!sysChart) {
    sysChart = new Chart($('sysChart'), {
      type: 'line',
      data: { labels: [], datasets: [
        { label: 'CPU %', data: [], borderColor: '#00E5FF', backgroundColor: 'rgba(0,229,255,.08)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 },
        { label: 'RAM %', data: [], borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,.08)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 }
      ]},
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { color: '#7d8fa3', boxWidth: 12, font: { size: 11 } } } },
        scales: { x: { grid: { display: false }, ticks: { color: '#7d8fa3', font: { size: 10 } } },
                  y: { grid: { color: 'rgba(255,255,255,.05)' }, ticks: { color: '#7d8fa3', font: { size: 10 }, suggestedMin: 0, suggestedMax: 100 } } }
      }
    });
  }
  api('/api/system').then(r => r.json()).catch(() => null).then(sys => {
    if (!sys) return;
    const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const cpu = sys.cpu_load || 0;
    const ram = sys.ram?.percentage || 0;
    const maxPts = 24;
    if (sysChart.data.labels.length >= maxPts) { sysChart.data.labels.shift(); sysChart.data.datasets.forEach(d => d.data.shift()); }
    sysChart.data.labels.push(now);
    sysChart.data.datasets[0].data.push(cpu);
    sysChart.data.datasets[1].data.push(ram);
    sysChart.update('none');
  });
}

/* ================== FILE MANAGER ================== */
let fmCurrentPath = '/mnt/harddisk';
async function loadFiles(path = fmCurrentPath) {
  fmCurrentPath = path;
  $('fmPath').innerText = path;
  const tbody = $('fmBody');
  if (tbody) showSkeleton(tbody, 5, 'text');
  try {
    const r = await api('/api/files?path=' + encodeURIComponent(path)).then(r => r.json()).catch(() => null);
    if (!r) { tbody.innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat</td></tr>'; return; }
    const items = r.items || [];
    items.sort((a, b) => a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : (a.isDirectory ? -1 : 1));
    tbody.innerHTML = items.map(item => `
      <tr>
        <td class="mono">${esc(item.name)}</td>
        <td><span class="badge ${item.isDirectory ? 'on' : 'off'}">${item.isDirectory ? 'Folder' : 'File'}</span></td>
        <td class="mono muted">${item.isDirectory ? '—' : fmt(item.size)}</td>
        <td>
          ${item.isDirectory ? `<button class="btn btn-ghost" onclick="loadFiles('${esc(item.path)}')" style="padding:4px 8px;font-size:11px"><img src="icons/folder.svg" alt="" class="btn-icon"> Buka</button>` : ''}
          <button class="btn btn-ghost" onclick="fmRename('${esc(item.path)}','${esc(item.name)}')" style="padding:4px 8px;font-size:11px"><img src="icons/edit.svg" alt="" class="btn-icon"></button>
          ${!item.isDirectory ? `<button class="btn btn-cyan" onclick="window.open('/api/download?path=${encodeURIComponent(item.path)}')" style="padding:4px 8px;font-size:11px"><img src="icons/download.svg" alt="" class="btn-icon"></button>` : ''}
          <button class="btn btn-red" onclick="fmDelete('${esc(item.path)}','${item.isDirectory}')" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="muted">Kosong</td></tr>';
  } catch (e) { console.warn(e); tbody.innerHTML = '<tr><td colspan="4" class="muted">Error</td></tr>'; }
}
async function fmNewFolder() {
  const name = prompt('Nama folder baru:');
  if (!name) return;
  const path = fmCurrentPath + '/' + name;
  try {
    const r = await api('/api/folder', { method: 'POST', body: JSON.stringify({ path }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('📁 Folder dibuat');
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}
function fmUpload() { $('fmFileInput').click(); }
async function fmDoUpload() {
  const file = $('fmFileInput').files[0];
  if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  try {
    const r = await api('/api/upload?path=' + encodeURIComponent(fmCurrentPath), { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('⬆️ Upload selesai');
    $('fmFileInput').value = '';
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}
async function fmDelete(path, isDir) {
  if (!confirm('Hapus ' + (isDir ? 'folder' : 'file') + ' ini?')) return;
  try {
    const r = await api('/api/files?path=' + encodeURIComponent(path), { method: 'DELETE' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🗑 Dihapus');
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}
async function fmRename(oldPath, oldName) {
  const newName = prompt('Nama baru:', oldName);
  if (!newName || newName === oldName) return;
  try {
    const r = await api('/api/files', { method: 'PUT', body: JSON.stringify({ oldPath, newName }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✏️ Berhasil diubah nama');
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}
function fmRefresh() { loadFiles(fmCurrentPath); }

/* ================== DOCKER & APPS ================== */
async function loadContainers() {
  const tbody = $('dkBody');
  if (tbody && !tbody.dataset.loaded) showSkeleton(tbody, 5, 'text');
  try {
    const cs = await api('/api/containers').then(r => r.json()).catch(() => []);
    if (tbody) tbody.dataset.loaded = '1';
    tbody.innerHTML = cs.map(c => `
      <tr>
        <td class="mono">${esc(c.name)}</td>
        <td class="mono muted">${esc(c.image)}</td>
        <td><span class="badge ${c.state === 'running' ? 'on' : 'off'}">${esc(c.status)}</span></td>
        <td>
          ${c.state !== 'running' ? `<button class="btn btn-cyan" onclick="dkAction('${c.id}','start')" style="padding:4px 8px;font-size:11px"><img src="icons/play.svg" alt="" class="btn-icon"></button>` : ''}
          ${c.state === 'running' ? `<button class="btn btn-ghost" onclick="dkAction('${c.id}','stop')" style="padding:4px 8px;font-size:11px"><img src="icons/stop.svg" alt="" class="btn-icon"></button>` : ''}
          <button class="btn btn-ghost" onclick="dkAction('${c.id}','restart')" style="padding:4px 8px;font-size:11px"><img src="icons/restart.svg" alt="" class="btn-icon"></button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="muted">Tidak ada container</td></tr>';
  } catch (e) { console.warn(e); }
}
async function dkAction(id, action) {
  try {
    const r = await api('/api/containers/' + id + '/' + action, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ Container ' + action);
    loadContainers();
  } catch (e) { toast('❌ ' + e.message); }
}
async function dkInstall() {
  const b = $('dkInstall')?.parentElement?.querySelector('.btn-cyan') || document.querySelector('#page-docker .btn-cyan');
  setLoading(b, true);
  const imageName = $('dkImage').value.trim();
  const containerName = $('dkName').value.trim();
  const portBinding = $('dkPort').value ? parseInt($('dkPort').value, 10) : null;
  const volumePath = $('dkVol').value.trim() || null;
  if (!imageName || !containerName) { setLoading(b, false); return toast('Image & nama container wajib diisi'); }
  try {
    const r = await api('/api/apps/install', { method: 'POST', body: JSON.stringify({ imageName, containerName, portBinding, volumePath }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ ' + d.message);
    $('dkImage').value = ''; $('dkName').value = ''; $('dkPort').value = ''; $('dkVol').value = '';
    loadContainers();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(b, false); }
}

/* ================== NETWORK & VLAN ================== */
async function loadNetwork() {
  const niBody = $('niBody'), vlBody = $('vlBody');
  if (niBody && !niBody.dataset.loaded) showSkeleton(niBody, 4, 'text');
  if (vlBody && !vlBody.dataset.loaded) showSkeleton(vlBody, 4, 'text');
  await Promise.all([loadInterfaces(), loadVlans()]);
}
async function loadInterfaces() {
  try {
    const r = await api('/api/network/interfaces').then(r => r.json()).catch(() => null);
    const items = (r?.interfaces || []).filter(i => i.address && !i.address.startsWith('127.'));
    const tbody = $('niBody');
    if (tbody) tbody.dataset.loaded = '1';
    tbody.innerHTML = items.map(i => `
      <tr><td class="mono">${esc(i.interface)}</td><td class="mono">${esc(i.address)}</td><td class="mono muted">${esc(i.netmask)}</td><td class="mono muted">${esc(i.mac)}</td></tr>
    `).join('') || '<tr><td colspan="4" class="muted">Tidak ada interface</td></tr>';
    const parentSel = $('vlParent');
    if (parentSel.dataset.loaded !== '1') {
      parentSel.innerHTML = items.map(i => `<option value="${esc(i.interface)}">${esc(i.interface)}</option>`).join('');
      parentSel.dataset.loaded = '1';
    }
  } catch (e) { console.warn(e); }
}
async function loadVlans() {
  try {
    const r = await api('/api/network/vlans').then(r => r.json()).catch(() => ({ vlans: [] }));
    const tbody = $('vlBody');
    if (tbody) tbody.dataset.loaded = '1';
    tbody.innerHTML = (r.vlans || []).map(v => `
      <tr><td class="mono">${esc(v.name)}</td><td class="mono">${esc(v.id)}</td><td class="mono">${esc(v.parent)}</td>
        <td><button class="btn btn-red" onclick="vlDelete('${esc(v.name)}')" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button></td></tr>
    `).join('') || '<tr><td colspan="4" class="muted">Belum ada VLAN</td></tr>';
  } catch (e) { console.warn(e); }
}
async function vlCreate() {
  const b = document.querySelector('#page-network .btn-cyan');
  setLoading(b, true);
  const parent = $('vlParent').value;
  const vlanId = parseInt($('vlId').value, 10);
  if (!parent || !vlanId) { setLoading(b, false); return toast('Parent & VLAN ID wajib diisi'); }
  try {
    const r = await api('/api/network/vlan', { method: 'POST', body: JSON.stringify({ parent, vlanId }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ VLAN dibuat');
    $('vlId').value = '';
    loadVlans();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(b, false); }
}
async function vlDelete(name) {
  if (!confirm('Hapus VLAN ' + name + '?')) return;
  try {
    const r = await api('/api/network/vlan', { method: 'DELETE', body: JSON.stringify({ vlanName: name }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🗑 VLAN dihapus');
    loadVlans();
  } catch (e) { toast('❌ ' + e.message); }
}

/* ================== PI-HOLE PAGE ================== */
async function loadPihole() {
  const lists = ['topBlocked', 'topPermitted', 'topClients'].map(id => $(id)).filter(Boolean);
  lists.forEach(el => showSkeleton(el, 4, 'text'));
  try {
    const [blk, sum, tb, tp, tc, cfg] = await Promise.all([
      phJ('dns/blocking').catch(() => null),
      phJ('stats/summary').catch(() => null),
      phJ('stats/top_domains?blocked=true&count=8').catch(() => null),
      phJ('stats/top_domains?blocked=false&count=8').catch(() => null),
      phJ('stats/top_clients?count=8').catch(() => null),
      phJ('config/dns/upstreams').catch(() => null)
    ]);
    const st = $('phState');
    if (!blk) {
      st.className = 'badge off'; st.innerText = 'FTL OFFLINE'; $('phToggle').checked = false;
    } else {
      const enabled = blk.blocking === 'enabled' || blk.blocking?.status === 'enabled' || blk.blocking?.enabled === true;
      $('phToggle').checked = !!enabled;
      st.className = 'badge ' + (enabled ? 'on' : 'off');
      st.innerText = enabled ? 'BLOCKING AKTIF' : 'BLOCKING NONAKTIF';
    }
    if (sum) { $('gvCount').innerText = fmt(sum.gravity?.domains_being_blocked); phBadgeSum(sum); }
    fillList('topBlocked',   tb?.domains || tb?.top_domains || [], 'name');
    fillList('topPermitted', tp?.domains || tp?.top_domains || [], 'name');
    fillList('topClients',   tc?.clients || [], x => x.name || x.ip);
    const ups = Array.isArray(cfg) ? cfg : (cfg?.upstreams || cfg?.dns?.upstreams || []);
    if (ups.length && !$('upInput').dataset.loaded) {
      $('upInput').value = ups.filter(u => typeof u === 'string').join(', ');
    }
    $('upInput').dataset.loaded = '1';
    phJ('info/version').then(v => { $('phVer').innerText = 'FTL ' + (v?.version?.ftl?.string || ''); }).catch(() => {});
  } catch (e) { console.warn(e); }
}
function fillList(id, arr, key) {
  $(id).innerHTML = (arr || []).map(x => {
    const nm = typeof key === 'function' ? key(x) : x[key];
    return `<li><span class="nm">${esc(nm || x.ip || '-')}</span><span class="ct">${fmt(x.count)}</span></li>`;
  }).join('') || '<li class="muted">Tidak ada data.</li>';
}
$('phToggle').onchange = async e => {
  const enable = e.target.checked;
  try {
    await phSetBlocking(enable, 0);
    toast(enable ? '🛡️ Blocking DIAKTIFKAN di FTL' : '⏸️ Blocking DINONAKTIFKAN');
    loadPihole();
  } catch (err) { e.target.checked = !enable; toast('Gagal: ' + err.message); }
};
async function phApplyTimer() {
  const b = $('phTimer').nextElementSibling;
  setLoading(b, true);
  const sec = +$('phTimer').value;
  try {
    await phSetBlocking(false, sec);
    toast(sec ? `⏱ Blocking mati ${sec} detik (timer FTL)` : '⏸ Blocking mati permanen');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(b, false); }
}
async function gravityUpdate() {
  const b = $('gvBtn');
  setLoading(b, true);
  try {
    await phGravity();
    toast('✅ Gravity berhasil diperbarui');
    loadPihole();
  } catch (e) { toast('Gagal gravity: ' + e.message); }
  finally { setLoading(b, false); }
}
async function saveUpstreams() {
  const b = $('upInput').nextElementSibling.nextElementSibling;
  setLoading(b, true);
  const list = $('upInput').value.split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) { setLoading(b, false); return toast('Isi minimal satu upstream'); }
  const shapes = [['PUT', list], ['PATCH', { value: list }], ['PATCH', { upstreams: list }], ['PUT', { upstreams: list }]];
  let lastErr = '';
  for (const [m, b2] of shapes) {
    const r = await ph('config/dns/upstreams', { method: m, body: JSON.stringify(b2) });
    if (r.ok) { toast('🔀 Upstream DNS disimpan & diterapkan FTL'); setLoading(b, false); return; }
    lastErr = await phErr(r);
    if (![400, 404, 405].includes(r.status)) break;
  }
  toast('Gagal upstream: ' + lastErr);
  setLoading(b, false);
}
function phBadgeSum(sum) {
  const b = $('phBadge');
  if (!sum) { b.className = 'badge off'; b.innerText = 'PI-HOLE: OFFLINE'; return; }
  b.className = 'badge on'; b.innerText = 'PI-HOLE: ONLINE';
}

/* ================== FIREWALL / DOMAINS ================== */
async function loadDomains() {
  showSkeleton($('listBlock'), 4, 'text');
  showSkeleton($('listAllow'), 4, 'text');
  try {
    const [b, a] = await Promise.all([
      phJ('domains/block/exact').catch(() => ({})),
      phJ('domains/allow/exact').catch(() => ({}))
    ]);
    domList('listBlock', b.domains || [], 'block');
    domList('listAllow', a.domains || [], 'allow');
  } catch (e) { console.warn(e); }
}
function domList(id, arr, type) {
  $(id).innerHTML = arr.map(d => `<li><span class="nm">${esc(d.domain)}</span>
    <span class="muted">${esc(d.comment || '')}</span>
    <button class="btn btn-red" onclick="delDomain('${type}','${encodeURIComponent(d.domain)}')"><img src="icons/delete.svg" alt="" class="btn-icon"></button></li>`).join('')
    || '<li class="muted">Kosong.</li>';
}
async function addDomainRule() {
  const b = $('fwDomain').parentElement.querySelector('.btn-cyan');
  setLoading(b, true);
  const dom = $('fwDomain').value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!dom) { setLoading(b, false); return toast('Domain kosong'); }
  const type = $('fwType').value, note = $('fwNote').value || 'via ARUGEN';
  try {
    const r = await ph(`domains/${type}/exact/${encodeURIComponent(dom)}`, {
      method: 'PUT', body: JSON.stringify({ comment: note, enabled: true })
    });
    if (r.status === 409) toast('ℹ️ ' + dom + ' sudah ada di list');
    else if (!r.ok) throw new Error(await phErr(r));
    else toast(`✅ ${dom} masuk ${type === 'block' ? 'BLACKLIST' : 'WHITELIST'}`);
    await phGravity().catch(() => {});
    $('fwDomain').value = ''; $('fwNote').value = '';
    loadDomains();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(b, false); }
}
async function delDomain(type, encDom) {
  const dom = decodeURIComponent(encDom);
  if (!confirm('Hapus ' + dom + ' dari ' + type + 'list?')) return;
  try {
    const r = await ph(`domains/${type}/exact/${encodeURIComponent(dom)}`, { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(await phErr(r));
    await phGravity().catch(() => {});
    toast('🗑 ' + dom + ' dihapus');
    loadDomains();
  } catch (e) { toast('Gagal: ' + e.message); }
}

/* ================== QUERY LOG ================== */
async function loadQueries() {
  const tbody = $('qBody');
  if (tbody && !tbody.dataset.loaded) showSkeleton(tbody, 5, 'text');
  try {
    const sec = +$('qRange').value, now = nowSec();
    const d = await phJ(`queries?from=${now - sec}&until=${now}`);
    if (tbody) tbody.dataset.loaded = '1';
    const f = $('qFilter').value.toLowerCase();
    const rows = (d.queries || []).slice().reverse()
      .filter(q => !f || String(q.name).toLowerCase().includes(f)).slice(0, 200);
    tbody.innerHTML = rows.map(q => {
      const [cls, lbl] = stLabel(q.status);
      return `<tr><td class="mono muted">${new Date(q.ts * 1000).toLocaleTimeString('id-ID')}</td>
        <td class="${cls}">${lbl}</td><td class="mono">${esc(q.name)}</td>
        <td class="muted">${esc(q.client || '')}</td><td class="muted">${esc(q.forward || '—')}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="muted">Tidak ada query.</td></tr>';
  } catch (e) { console.warn(e); }
}
$('qFilter').oninput = () => loadQueries();
$('qRange').onchange = () => loadQueries();
const STMAP = {
  GRAVITY: ['t-blk', 'GRAVITY'], REGEX: ['t-blk', 'REGEX'], DENYLIST: ['t-blk', 'DENYLIST'],
  EXTERNAL_BLOCKED_IP: ['t-blk', 'EXT-BLK'], EXTERNAL_BLOCKED_NULL: ['t-blk', 'EXT-BLK'],
  EXTERNAL_BLOCKED_NXRA: ['t-blk', 'EXT-BLK'], FORWARDED: ['t-fwd', 'FORWARD'],
  CACHE: ['t-cache', 'CACHE'], DNSSEC: ['t-warn', 'DNSSEC'], UNANSWERED: ['t-warn', 'NO-ANS']
};
const stLabel = s => STMAP[String(s).toUpperCase()] || ['t-warn', String(s).toUpperCase()];

/* ================== DIAGNOSTIK ================== */
async function runDiag() {
  const btn = $('diagBtn');
  setLoading(btn, true);
  try {
    const r = await api('/api/diag').then(r => r.json()).catch(() => null);
    if (!r) { $('dgBody').innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat diagnostik</td></tr>'; return; }
    $('dgBody').innerHTML = (r.results || []).map(c => `
      <tr>
        <td class="mono">${esc(c.label)}</td>
        <td><span class="badge ${c.ok ? 'on' : 'off'}">${c.ok ? 'OK' : 'FAIL'}</span></td>
        <td class="mono muted">${c.ms}ms</td>
        <td class="muted">${esc(c.detail)}</td>
      </tr>
    `).join('');
  } catch (e) { console.warn(e); }
  finally { setLoading(btn, false); }
}

/* ================== TERMINAL ================== */
function termConnect() {
  if (termWs) return;
  if (!AT) return toast('Login diperlukan');
  const btn = $('termConnBtn');
  setLoading(btn, true);
  const url = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/api/terminal?token=' + AT;
  termWs = new WebSocket(url);
  termWs.onopen = () => { updateTermUI(true); toast('🔌 Terminal terhubung'); setLoading(btn, false); };
  termWs.onmessage = e => { appendTerm(e.data); };
  termWs.onclose = () => { updateTermUI(false); toast('🔌 Terminal terputus'); termWs = null; setLoading(btn, false); };
  termWs.onerror = () => { updateTermUI(false); toast('❌ Terminal error'); termWs = null; setLoading(btn, false); };
}
function termDisconnect() {
  if (termWs) { termWs.close(); termWs = null; }
  const btn = $('termConnBtn');
  if (btn) setLoading(btn, false);
}
function updateTermUI(connected) {
  const s = $('termState'), c = $('termConnBtn'), d = $('termDiscBtn');
  s.className = 'badge ' + (connected ? 'on' : 'off');
  s.innerText = connected ? 'TERHUBUNG' : 'TERPUTUS';
  c.disabled = connected; d.disabled = !connected;
}
function appendTerm(data) {
  const box = $('termArea');
  box.innerText += data;
  box.scrollTop = box.scrollHeight;
}
document.addEventListener('keydown', e => {
  if (termWs && document.activeElement === document.body) {
    if (e.key.length === 1 || ['Enter','Backspace','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Escape'].includes(e.key)) {
      e.preventDefault();
      let ch = e.key === 'Enter' ? '\r' : e.key === 'Backspace' ? '\x7f' : e.key === 'Tab' ? '\t' : e.key;
      if (ch.length === 1 || ch === '\r' || ch === '\x7f' || ch === '\t') termWs.send(ch);
    }
  }
});

/* ================== SETTINGS ================== */
async function loadSettings() {
  const cards = ['siHost', 'siNode', 'siUp', 'siMem', 'siDocker', 'siPihole'].map(id => $(id)).filter(Boolean);
  cards.forEach(el => showSkeleton(el.parentElement, 1, 'text'));
  try {
    const [health, upt] = await Promise.all([
      api('/api/health').then(r => r.json()).catch(() => null),
      api('/api/system/uptime').then(r => r.json()).catch(() => null)
    ]);
    if (health) {
      $('siHost').innerText = health.node || '—';
      $('siNode').innerText = health.node || '—';
      $('siUp').innerText = upt?.uptime_human || (health.uptime + 's');
      $('siMem').innerText = health.memory || '—';
      $('siDocker').innerText = health.docker || '—';
      $('siPihole').innerText = health.apps?.pihole?.status || '—';
    }
  } catch (e) { console.warn(e); }
}
async function phHealth() {
  try {
    const d = await api('/api/pihole/health').then(r => r.json()).catch(() => ({ ok: false }));
    const b = $('setPhBadge');
    b.className = 'badge ' + (d.ok ? 'on' : 'off');
    b.innerText = d.ok ? ('TERHUBUNG • ' + d.version) : ('BELUM TERHUBUNG' + (d.error ? ' • ' + d.error : ''));
    if (d.url && !$('phUrl').value) $('phUrl').value = d.url;
  } catch (e) { console.warn(e); }
}
async function savePhConfig() {
  const b = $('phUrl').parentElement.querySelector('.btn-cyan');
  setLoading(b, true);
  const url = $('phUrl').value.trim(), pw = $('phPass').value.trim();
  if (!url) { setLoading(b, false); return toast('URL wajib diisi'); }
  const r = await api('/api/pihole/config', { method: 'POST', body: JSON.stringify({ url, password: pw || undefined }) });
  const d = await r.json();
  toast(d.message || d.error);
  if (r.ok) $('phPass').value = '';
  phHealth();
  setLoading(b, false);
}
$('pwForm').onsubmit = async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  setLoading(btn, true);
  const fd = Object.fromEntries(new FormData(e.target).entries());
  const r = await api('/api/change-password', { method: 'POST', body: JSON.stringify(fd) });
  const d = await r.json();
  $('pwMsg').innerText = d.message || d.error;
  if (r.ok) setTimeout(doLogout, 2000);
  setLoading(btn, false);
};
async function rebootServer() {
  if (!confirm('Reboot server sekarang?')) return;
  const b = document.querySelector('#page-settings .btn-red');
  setLoading(b, true);
  await api('/api/system/reboot', { method: 'POST' });
  toast('Perintah reboot dikirim…');
  setLoading(b, false);
}

/* ================== INIT ================== */
if (AT) enter();