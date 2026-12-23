/* ================== NAV & ROUTING ================== */
const timers = {};
const pollBusy = {};

const META = {
  dashboard:  ['DASHBOARD',    'Ringkasan sistem (CPU, RAM, Storage, Network)'],
  files:      ['FILE MANAGER', 'Kelola file di data directory (ARUGEN_DATA_DIR)'],
  docker:     ['DOCKER & APPS', 'Container & install aplikasi'],
  'app-store': ['APP STORE',    'Katalog aplikasi terverifikasi'],
  network:    ['NETWORK & VLAN', 'Interface & VLAN management'],
  storage:    ['STORAGE',        'Disk, partisi & mount detail'],
  backup:     ['BACKUP',         'Arsip data penting & restore'],
  updates:    ['UPDATES',        'Update OS & reverse proxy status'],
  pihole:     ['PI-HOLE',      'DNS & ad-blocking control'],
  fw:         ['FIREWALL & DOMAINS', 'Blacklist / whitelist domain'],
  qlog:       ['QUERY LOG',    'Seluruh permintaan DNS'],
  diag:       ['UJI COBA',     'Diagnostik sistem'],
  terminal:   ['TERMINAL',     'Terminal sistem (WebSocket)'],
  settings:   ['PENGATURAN',   'Password, Pi-hole config, system info']
};

function openDrawer() {
  const side = $('shell')?.querySelector('.side');
  const overlay = $('drawerOverlay');
  const btn = $('menuBtn');
  if (side) {
    side.classList.add('open');
    side.setAttribute('aria-hidden', 'false');
  }
  if (overlay) { overlay.classList.add('show'); overlay.setAttribute('aria-hidden', 'false'); }
  if (btn) { btn.setAttribute('aria-expanded', 'true'); }
  document.body.style.overflow = 'hidden';
}

function closeDrawer(restoreFocus) {
  const side = $('shell')?.querySelector('.side');
  const overlay = $('drawerOverlay');
  const btn = $('menuBtn');
  if (side) { side.classList.remove('open'); side.setAttribute('aria-hidden', 'true'); }
  if (overlay) { overlay.classList.remove('show'); overlay.setAttribute('aria-hidden', 'true'); }
  if (btn) {
    btn.setAttribute('aria-expanded', 'false');
    // PHASE 24: kembalikan fokus ke tombol menu hanya bila drawer benar-benar sedang terbuka.
    if (restoreFocus === true) btn.focus({ preventScroll: true });
  }
  document.body.style.overflow = '';
}

function toggleDrawer() {
  const side = $('shell')?.querySelector('.side');
  if (side?.classList.contains('open')) closeDrawer(); else openDrawer();
}

function go(page) {
  document.querySelectorAll('.page').forEach(x => x.classList.add('hidden'));
  document.querySelectorAll('.nav').forEach(n => n.classList.remove('active'));
  const pg = $('page-' + page);
  if (pg) pg.classList.remove('hidden');
  const nav = document.querySelector('[data-p="' + page + '"]');
  if (nav) nav.classList.add('active');
  const meta = META[page] || ['', ''];
  $('pgTitle').innerText = meta[0];
  $('pgSub').innerText = meta[1];

  Object.keys(timers).forEach(k => { clearInterval(timers[k]); delete timers[k]; });
  abortAll();
  if (termWs && page !== 'terminal') { termWs.close(); termWs = null; updateTermUI(false); }

  closeDrawer();

  schedulePage(page);
  healthFailCount = 0;
  if (page === 'dashboard')   { loadDashboard(); }
  if (page === 'files')       loadFiles();
  if (page === 'docker')      { loadContainers(); }
  if (page === 'app-store')   { loadAppStore(); }
  if (page === 'network')     { loadNetwork(); }
  if (page === 'storage')     { loadStorage(); }
  if (page === 'backup')      { loadBackup(); }
  if (page === 'updates')     { loadUpdates(); }
  if (page === 'pihole')      { loadPihole(); loadPhApp(); }
  if (page === 'fw')          loadDomains();
  if (page === 'qlog')        { loadQueries(); }
  if (page === 'diag')        { runDiag(); loadNeutron(); }
  if (page === 'terminal')    termConnect();
  if (page === 'settings')    { loadSettings(); phHealth(); }
}

document.querySelectorAll('.nav').forEach(n => {
  n.onclick = () => go(n.dataset.p);
  // Aksesibilitas: item nav dapat difokus & diaktifkan dari keyboard.
  n.tabIndex = 0;
  n.setAttribute('role', 'link');
  n.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(n.dataset.p); }
  };
});

function currentPage() {
  return $('page-dashboard').classList.contains('hidden') ?
    Array.from(document.querySelectorAll('.nav')).find(n => n.classList.contains('active'))?.dataset.p || 'dashboard'
    : 'dashboard';
}

// Page dari URL (?page=..., dipakai PWA shortcuts). Validasi thd META + RBAC:
// - halaman tak dikenal -> dashboard (jangan redirect aneh).
// - halaman admin-data hanya untuk role admin (mencegah viewer membuka panel admin).
function pageFromUrl() {
  let p = 'dashboard';
  try { p = new URLSearchParams(location.search).get('page') || 'dashboard'; } catch (_) { /* fallback */ }
  if (!META[p]) p = 'dashboard';
  const nav = document.querySelector('[data-p="' + p + '"]');
  if (nav && nav.hasAttribute('data-admin') && window.__currentRole !== 'admin') p = 'dashboard';
  return p;
}

function shouldPoll() {
  return !document.hidden;
}

/* ================== BACKEND HEALTH CHECK ================== */
let backendHealthy = true;
let healthFailCount = 0;
const HEALTH_FAIL_THRESHOLD = 3;

async function checkBackendHealth() {
  try {
    const r = await fetchWithTimeout('/api/health', { method: 'GET', headers: {} });
    if (r.ok) {
      const d = await r.json().catch(() => ({}));
      if (d.status === 'ok') {
        backendHealthy = true;
        healthFailCount = 0;
      } else {
        healthFailCount++;
        if (healthFailCount >= HEALTH_FAIL_THRESHOLD) backendHealthy = false;
      }
    } else {
      healthFailCount++;
      if (healthFailCount >= HEALTH_FAIL_THRESHOLD) backendHealthy = false;
    }
  } catch (_) {
    healthFailCount++;
    if (healthFailCount >= HEALTH_FAIL_THRESHOLD) backendHealthy = false;
  }
  updateOnlineIndicator();
}

function updateOnlineIndicator() {
  const indicator = $('offlineIndicator');
  if (!indicator) return;
  if (backendHealthy) {
    indicator.classList.remove('show');
    indicator.style.transform = 'translateY(-100%)';
  } else {
    indicator.classList.add('show');
    indicator.style.transform = 'translateY(0)';
  }
}

/* ================== OFFLINE DETECTION ================== */
let wasOnline = navigator.onLine;
function updateOnlineStatus() {
  if (navigator.onLine) {
    if (!wasOnline) toast('🔌 Koneksi pulih');
  } else {
    toast('⚠️ Offline - mode terbatas');
  }
  wasOnline = navigator.onLine;
  if (navigator.onLine) schedulePage(currentPage());
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);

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
  if (e.key === 'Escape') {
    if (!$('dlgOverlay').classList.contains('hidden')) return;
    const side = $('shell')?.querySelector('.side');
    if (side?.classList.contains('open')) { e.preventDefault(); closeDrawer(true); return; }
  }
  const key = (e.ctrlKey ? 'control+' : '') + e.key.toLowerCase();
  if (shortcuts.has(key)) { e.preventDefault(); shortcuts.get(key)(); }
});

/* ================== DRAWER EVENTS ================== */
function initDrawer() {
  const menuBtn = $('menuBtn');
  const overlay = $('drawerOverlay');
  if (menuBtn) menuBtn.onclick = toggleDrawer;
  if (overlay) overlay.onclick = () => closeDrawer(true);
}

/* ================== SIDEBAR COLLAPSE ================== */
function initSidebarCollapse() {
  const side = document.querySelector('.side');
  const btn = $('collapseBtn');
  if (!side || !btn) return;
  const apply = (c) => {
    side.classList.toggle('collapsed', c);
    btn.setAttribute('aria-expanded', String(!c));
  };
  apply(localStorage.getItem('arugen-side-collapsed') === '1');
  btn.onclick = () => {
    const c = !side.classList.contains('collapsed');
    localStorage.setItem('arugen-side-collapsed', c ? '1' : '0');
    apply(c);
    ChartUtils.resizeCanvases();
  };
}

/* ================== THEME TOGGLE ================== */
// Mode: 'light' | 'dark' | 'adaptive'. Adaptive mengikuti prefers-color-scheme.
function resolveTheme(saved) {
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function initTheme() {
  const saved = localStorage.getItem('arugen-theme');
  const theme = resolveTheme(saved);
  document.documentElement.dataset.theme = theme;
  // 'saving' (anti-flash) dilepas setelah style pertama diterapkan.
  requestAnimationFrame(() => document.documentElement.classList.remove('theme-saving'));
  if (saved !== 'light' && saved !== 'dark' && window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (!document.documentElement.dataset.themePinned) initTheme();
    });
  }
  updateThemeIcons(theme);
}

function toggleTheme() {
  // Siklus: dark -> light -> adaptive -> dark
  const saved = localStorage.getItem('arugen-theme');
  const next = saved === 'dark' ? 'light' : saved === 'light' ? 'adaptive' : 'dark';
  document.documentElement.dataset.themePinned = next === 'adaptive' ? '' : '1';
  localStorage.setItem('arugen-theme', next);
  document.documentElement.dataset.theme = resolveTheme(next);
  updateThemeIcons(resolveTheme(next));
    window.ChartUtils.resizeCanvases();
  }

function updateThemeIcons(theme) {
  const sun = $('themeIconSun');
  const moon = $('themeIconMoon');
  if (theme === 'dark') {
    if (sun) sun.classList.remove('hidden');
    if (moon) moon.classList.add('hidden');
  } else {
    if (sun) sun.classList.add('hidden');
    if (moon) moon.classList.remove('hidden');
  }
}

/* ================== THEME TOGGLE EVENT ================== */
document.addEventListener('click', e => {
  const btn = e.target.closest('#themeToggle');
  if (btn) toggleTheme();
  const rf = e.target.closest('#refreshDashboard');
  if (rf) { loadDashboard(); }
});

function schedulePage(page) {
  if (!AT) return;
  Object.keys(timers).forEach(k => { clearInterval(timers[k]); delete timers[k]; });
  if (!shouldPoll()) return;
  if (page === 'dashboard')   timers.dash = setInterval(() => {
    // Hemat CPU/RAM: jangan polling saat tab tersembunyi atau masih ada request berjalan.
    if (document.hidden || pollBusy.dash || currentPage() !== 'dashboard') return;
    pollBusy.dash = true;
    loadDashboard().finally(() => { pollBusy.dash = false; });
  }, 5000);
  if (page === 'docker')      timers.dk = setInterval(() => loadContainers(), 15000);
  if (page === 'network')     timers.net = setInterval(() => loadNetwork(), 30000);
  if (page === 'storage')     timers.st = setInterval(() => loadStorage(), 30000);
  if (page === 'updates')     timers.up = setInterval(() => loadUpdates(), 60000);
  if (page === 'pihole')      timers.ph = setInterval(() => { loadPihole(); loadPhApp(); }, 10000);
  if (page === 'qlog')        timers.q = setInterval(() => { if ($('qAuto').checked) loadQueries(); }, 10000);
  checkBackendHealth();
}

/* ================== GLOBAL START ================== */
function startGlobal() {
  initDrawer();
  initSidebarCollapse();
  initTheme();
  backendHealthy = true;
  healthFailCount = 0;
  updateOnlineIndicator();
  const clockTimer = setInterval(() => { if (!document.hidden) $('clock').innerText = new Date().toLocaleTimeString('id-ID'); }, 1000);
  checkBackendHealth();
  timers.health = setInterval(checkBackendHealth, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      abortAll();
      Object.keys(timers).forEach(k => { clearInterval(timers[k]); delete timers[k]; });
    } else {
      healthFailCount = 0;
      checkBackendHealth();
      schedulePage(currentPage());
    }
  });
}
