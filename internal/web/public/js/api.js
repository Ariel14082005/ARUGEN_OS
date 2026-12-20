/* ================== FETCH WRAPPER (timeout + dedup) ================== */
const API_TIMEOUT = 8000;
const inflight = new Map();

function fetchWithTimeout(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const key = method + ' ' + url;
  const ctrl = new AbortController();
  if (method === 'GET') {
    const prev = inflight.get(key);
    if (prev) prev.abort();
    inflight.set(key, ctrl);
  }
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT);
  const done = () => { if (timer) clearTimeout(timer); if (inflight.get(key) === ctrl) inflight.delete(key); };
  return fetch(url, { ...options, signal: ctrl.signal }).then(r => { done(); return r; }, e => { done(); throw e; });
}

function abortAll() {
  inflight.forEach(c => { try { c.abort(); } catch (_) {} });
  inflight.clear();
}

/* ================== AUTH ================== */
let AT = localStorage.getItem('at'), RT = localStorage.getItem('rt');
let CF = localStorage.getItem('cf'); // CSRF token (double-submit)

/* ================== API ================== */
async function api(p, o = {}) {
  o.headers = o.headers || {};
  if (typeof o.body === 'string') o.headers['Content-Type'] = 'application/json';
  if (AT) {
    o.headers['Authorization'] = 'Bearer ' + AT;
    // CSRF double-submit pada mutasi (server memverifikasi hanya utk non-GET)
    o.headers['X-CSRF-Token'] = CF || '';
  }
  let r = await fetchWithTimeout(p, o);
  if (r.status === 401 && RT) {
    let rr;
    try {
      rr = await fetchWithTimeout('/api/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: RT, accessToken: AT })
      });
    } catch (_) { rr = null; }
    if (rr && rr.ok) {
      const d = await rr.json();
      AT = d.accessToken; RT = d.refreshToken; CF = d.csrf;
      localStorage.setItem('at', AT); localStorage.setItem('rt', RT); localStorage.setItem('cf', CF);
      o.headers['Authorization'] = 'Bearer ' + AT;
      o.headers['X-CSRF-Token'] = CF;
      r = await fetchWithTimeout(p, o);
    }
    if (r.status === 401) doLogout('Sesi berakhir, silakan masuk kembali');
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

/* ================== LOGOUT ================== */
function doLogout(msg = '') {
  AT = RT = null; CF = null;
  localStorage.removeItem('at'); localStorage.removeItem('rt'); localStorage.removeItem('cf');
  Object.values(timers).forEach(clearInterval);
  timers = {};
  abortAll();
  if (termWs) { termWs.close(); termWs = null; updateTermUI(false); }
  if (msg) {
    sessionStorage.setItem('logoutMsg', msg);
    location.reload();
  } else {
    location.reload();
  }
}

/* ================== LOGIN ================== */
$('btnLogout').onclick = () => {
  api('/api/logout', { method: 'POST', body: JSON.stringify({ accessToken: AT, refreshToken: RT }) });
  doLogout();
};

const savedMsg = sessionStorage.getItem('logoutMsg');
if (savedMsg) {
  sessionStorage.removeItem('logoutMsg');
  $('loginErr').innerText = savedMsg;
}

$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const btn = $('loginBtn');
  if (btn && btn.disabled) return; // cegah double-submit saat login berjalan
  $('loginErr').innerText = '';
  setLoading(btn, true);
  try {
    const r = await fetchWithTimeout('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: $('loginUser').value, password: $('loginPass').value, totp: $('loginTotp').value || undefined })
    });
    const d = await r.json();
    if (d.need2fa) {
      // Password benar, 2FA aktif: minta kode, jangan bersihkan password.
      $('loginTotp').classList.remove('hidden'); $('loginTotp').focus();
      $('loginErr').innerText = d.error || 'Masukkan kode 2FA.';
      return;
    }
    if (!r.ok) { $('loginErr').innerText = d.error || 'Gagal'; return; }
    $('loginTotp').classList.add('hidden'); $('loginTotp').value = '';
    AT = d.accessToken; RT = d.refreshToken; CF = d.csrf;
    localStorage.setItem('at', AT); localStorage.setItem('rt', RT); localStorage.setItem('cf', CF);
    localStorage.setItem('username', d.username || ''); localStorage.setItem('role', d.role || 'user');
    window.__currentUser = d.username || 'admin';
    window.__currentRole = d.role || 'user';
    if (d.mustChangePassword) { showPwChange(d.username); return; }
    enter();
  } finally {
    setLoading(btn, false);
  }
};

/* v5.7.1: password awal wajib diganti sebelum masuk dashboard. */
function showPwChange(username) {
  $('loginForm').classList.add('hidden');
  $('pwChangeForm')?.classList.remove('hidden');
  $('pwOld').value = ''; $('pwNew').value = ''; $('pwNew2').value = '';
  $('pwChangeErr').innerText = '';
  $('pwOld').focus();
  window.__pwUser = username;
}

$('pwChangeForm').onsubmit = async e => {
  e.preventDefault();
  const btn = $('pwChangeBtn');
  $('pwChangeErr').innerText = '';
  if ($('pwNew').value !== $('pwNew2').value) { $('pwChangeErr').innerText = 'Konfirmasi password tidak cocok.'; return; }
  setLoading(btn, true);
  try {
    const r = await api('/api/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword: $('pwOld').value, newPassword: $('pwNew').value })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { $('pwChangeErr').innerText = d.error || 'Gagal mengganti password.'; return; }
    doLogout('Password diganti. Silakan login dengan password baru.');
  } finally {
    setLoading(btn, false);
  }
};

function enter() {
  $('loginOverlay').classList.add('hidden');
  $('shell').classList.remove('hidden');
  go(pageFromUrl());
  startGlobal();
}

// v5.7.1: halaman dimuat ulang saat masih wajib-ganti-password → tampilkan form
// ganti, bukan dashboard (semua endpoint lain akan ditolak 403).
(async function mustChangeGate() {
  if (!AT) return;
  try {
    const r = await fetchWithTimeout('/api/health', { method: 'GET', headers: { Authorization: 'Bearer ' + AT } });
    const d = await r.json().catch(() => ({}));
    if (r.status === 403 && d.mustChangePassword) showPwChange(localStorage.getItem('username'));
  } catch (_) { /* offline: biarkan alur normal */ }
})();