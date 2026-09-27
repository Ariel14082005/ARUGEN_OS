'use strict';
/* ARUGEN OS — Security & Integration Test Suite.
 * Menggunakan node:test (built-in, tanpa dependency tambahan).
 * Menargetkan instance temporer (ARUGEN_TEST_URL) via test/helpers/run-integration.js,
 * bukan server produksi. Kredensial admin dari ARUGEN_TEST_USER/PASS.
 * Jalankan: node --test test/
 */
const { test } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const U = process.env.ARUGEN_TEST_USER || 'admin';
const P = process.env.ARUGEN_TEST_PASS || 'admin';

// Login TUNGGAL di scope modul (hindari rate-limit & race antar-test).
let TOKEN = null;
let CSRF = null;

async function login() {
  const r = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: U, password: P })
  });
  if (!r.ok) throw new Error('Gagal login test (HTTP ' + r.status + ')');
  return r.json();
}

async function jreq(method, p, { body, auth = true, headers = {} } = {}) {
  if (auth) await loginReady; // pastikan TOKEN siap
  const h = { ...headers };
  if (body !== undefined && typeof body === 'object') h['Content-Type'] = 'application/json';
  if (auth && TOKEN) {
    h['Authorization'] = 'Bearer ' + TOKEN;
    // CSRF double-submit: wajib pada mutasi (POST/PUT/DELETE/PATCH)
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method.toUpperCase()) && CSRF) {
      h['X-CSRF-Token'] = CSRF;
    }
  }
  const res = await fetch(BASE + p, {
    method, headers: h,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

// Boot: login SEKALI di scope modul (hindari rate-limit & race).
// Tidak ada `before` di node:test v20; gunakan promise yang di-await tiap test.
const loginReady = login().then(d => { TOKEN = d.accessToken; CSRF = d.csrf; return d; }).catch(e => { console.error('[test] login gagal:', e.message); return null; });

test('[AUTH] Login benar → 200 + token', async () => {
  const { status, data } = await jreq('POST', '/api/login', { auth: false, body: { username: U, password: P } });
  assert.strictEqual(status, 200);
  assert.ok(data.accessToken && data.refreshToken);
});

test('[AUTH] Login salah → 401', async () => {
  const { status } = await jreq('POST', '/api/login', { auth: false, body: { username: U, password: 'salah' } });
  assert.strictEqual(status, 401);
});

test('[AUTH] Endpoint tanpa token → 401', async () => {
  const { status } = await jreq('GET', '/api/system', { auth: false });
  assert.strictEqual(status, 401);
});

test('[AUTH] Token invalid → 401', async () => {
  const { status } = await jreq('GET', '/api/system', { auth: false, headers: { Authorization: 'Bearer AT-INVALID' } });
  assert.strictEqual(status, 401);
});

test('[AUTH] Refresh valid → token baru', async () => {
  const l = await login();
  const { status, data } = await jreq('POST', '/api/refresh', { auth: false, body: { refreshToken: l.refreshToken } });
  assert.strictEqual(status, 200);
  assert.ok(data.accessToken && data.refreshToken);
});

test('[AUTH] Refresh invalid → 401', async () => {
  const { status } = await jreq('POST', '/api/refresh', { auth: false, body: { refreshToken: 'RT-INVALID' } });
  assert.strictEqual(status, 401);
});

test('[AUTH] Logout → token menjadi tidak valid', async () => {
  const l = await login();
  // logout DENGAN token yang akan dihapus (header + body)
  const lo = await fetch(BASE + '/api/logout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + l.accessToken, 'X-CSRF-Token': l.csrf },
    body: JSON.stringify({ accessToken: l.accessToken })
  });
  assert.strictEqual(lo.status, 200, 'logout sukses');
  const after = await fetch(BASE + '/api/system', { headers: { Authorization: 'Bearer ' + l.accessToken } });
  assert.strictEqual(after.status, 401, 'token yang di-logout invalid, dapat: ' + after.status);
});

test('[CSRF] Mutasi TANPA X-CSRF-Token → 403', async () => {
  await loginReady;
  const res = await fetch(BASE + '/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + TOKEN }
  });
  assert.strictEqual(res.status, 403, 'CSRF wajib pada mutasi, dapat: ' + res.status);
});

test('[CSRF] Mutasi dengan token CSRF SALAH → 403', async () => {
  await loginReady;
  const res = await fetch(BASE + '/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + TOKEN, 'X-CSRF-Token': 'salah-invalid-token' }
  });
  assert.strictEqual(res.status, 403, 'CSRF salah ditolak, dapat: ' + res.status);
});

test('[AUTH] Token VIA QUERY STRING ditolak (anti leak Referer)', async () => {
  const { status } = await jreq('GET', '/api/system?token=xxx', { auth: false });
  assert.strictEqual(status, 401, 'query-string token tidak lagi diterima, dapat: ' + status);
});

test('[FILE] Traversal ../ → ditolak', async () => {
  const { status } = await jreq('GET', '/api/files?path=' + encodeURIComponent('../../../etc/passwd'));
  assert.ok([401, 403, 400].includes(status), 'ditolak, dapat: ' + status);
});

test('[FILE] Akses /etc/passwd → ditolak', async () => {
  const { status } = await jreq('GET', '/api/files?path=' + encodeURIComponent('/etc/passwd'));
  assert.ok([401, 403, 400].includes(status));
});

test('[FILE] Download /etc/shadow → ditolak', async () => {
  const { status } = await jreq('GET', '/api/download?path=' + encodeURIComponent('/etc/shadow'));
  assert.ok([401, 403, 400, 404].includes(status));
});

test('[FILE] List allowed root → 200 + array items', async () => {
  // pakai ARUGEN_DATA_DIR saat diset (ephemeral runner) agar selaras dgn root server
  const root = process.env.ARUGEN_DATA_DIR || '/mnt/harddisk';
  const { status, data } = await jreq('GET', '/api/files?path=' + encodeURIComponent(root));
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data.items));
});

test('[DOCKER] List containers → 200 (auth)', async () => {
  const { status, data } = await jreq('GET', '/api/containers');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data));
});

test('[DOCKER] Action invalid id/action → 400', async () => {
  const { status } = await jreq('POST', '/api/containers/abc/INJECT', { body: {} });
  assert.strictEqual(status, 400);
});

test('[DOCKER] Install app unknown → 400', async () => {
  const { status } = await jreq('POST', '/api/apps/install', { body: { appId: 'tidak-ada' } });
  assert.strictEqual(status, 400);
});

test('[DOCKER] Arbitrer image (bukan appId) → 400', async () => {
  const { status } = await jreq('POST', '/api/apps/install', { body: { imageName: 'evil/image', containerName: 'hack' } });
  assert.strictEqual(status, 400);
});

test('[APPSTORE] Catalog dari manifest → 200 + image di-pin (bukan :latest)', async () => {
  const { status, data } = await jreq('GET', '/api/apps/catalog');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data.catalog) && data.catalog.length >= 1);
  for (const app of data.catalog) {
    assert.ok(!app.image.endsWith(':latest') && !app.image.endsWith(':stable'), 'image di-pin: ' + app.image);
    assert.ok(app.id && app.image, 'punya id & image');
  }
});

test('[PORT] Port-check → 200 + used/free', async () => {
  const { status, data } = await jreq('GET', '/api/apps/port-check');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data.ports?.used) && Array.isArray(data.ports?.free));
});

test('[STORAGE] Detail storage → 200 + disks/mounts', async () => {
  const { status, data } = await jreq('GET', '/api/storage');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data.disks) && Array.isArray(data.mounts));
});

test('[BACKUP] Create backup → 200 + arsip valid (tar.gz)', async () => {
  const { status, data } = await jreq('POST', '/api/backup');
  assert.strictEqual(status, 200);
  assert.ok(data.name && data.success, 'backup name was maintained');
  assert.ok(data.name.endsWith('.tar.gz'));
});

test('[BACKUP] List backup → 200 + array', async () => {
  const { status, data } = await jreq('GET', '/api/backup');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data.backups));
});

test('[BACKUP] Restore nama tidak valid (path traversal) → 400', async () => {
  const { status } = await jreq('POST', '/api/backup/restore', { body: { name: '../../etc/passwd.tar.gz' } });
  assert.strictEqual(status, 400);
});

test('[BACKUP] Restore tanpa nama → 400', async () => {
  const { status } = await jreq('POST', '/api/backup/restore', { body: {} });
  assert.strictEqual(status, 400);
});

test('[FW] Status firewall → 200 + rules array', async () => {
  const { status, data } = await jreq('GET', '/api/firewall');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(data.rules));
  // P2 disclosure: respons TIDAK boleh membocorkan jalur absolut file rules ke UI.
  assert.strictEqual(data.rulesFile, undefined, 'rulesFile (jalur absolut) harus disembunyikan');
});

test('[FW] Rule invalid (port 70000) → 400', async () => {
  const { status } = await jreq('POST', '/api/firewall/rule', { body: { rule: { action: 'deny', protocol: 'tcp', port: 70000 } } });
  assert.strictEqual(status, 400);
});

test('[FW] Self-lock guard: DENY port server sendiri → 400', async () => {
  // port server diambil dari BASE (ephemeral runner memakai port acak)
  const serverPort = Number(new URL(BASE).port) || 8080;
  const { status, data } = await jreq('POST', '/api/firewall/rule', { body: { rule: { action: 'deny', protocol: 'tcp', port: serverPort } } });
  assert.strictEqual(status, 400);
  assert.match(data.error, /kunci|mengunci/i);
});

test('[UPDATE] Status update → 200 + repo info (remote ter-redact)', async () => {
  const { status, data } = await jreq('GET', '/api/update/status');
  assert.strictEqual(status, 200);
  assert.ok(data.hasRepo === true);
  assert.ok(data.branch);
  // remote MURAL: tidak boleh memuat token/PAT
  assert.ok(!/@ghp_/.test(data.remote || ''), 'remote tidak memuat PAT: ' + data.remote);
});

test('[PROXY] Status reverse proxy → 200 + running boolean', async () => {
  const { status, data } = await jreq('GET', '/api/proxy/status');
  assert.strictEqual(status, 200);
  assert.strictEqual(typeof data.running, 'boolean');
});

test('[BOOT] Bootstrap installer → 200 + ready/deps', async () => {
  const r = await fetch(BASE + '/api/bootstrap');
  const data = await r.json();
  assert.strictEqual(r.status, 200);
  assert.ok(Array.isArray(data.checks));
  assert.strictEqual(typeof data.ready, 'boolean');
});

test('[RBAC] admin login → role=admin', async () => {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: U, password: P }) });
  const d = await r.json();
  assert.strictEqual(r.status, 200);
  assert.strictEqual(d.role, 'admin');
  assert.ok(d.accessToken);
});

test('[RBAC] viewer role: GET allowed, POST mutasi → 403', async () => {
  // admin buat user viewer test
  const login = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: U, password: P }) });
  const admin = await login.json();
  const add = await fetch(BASE + '/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ username: 'tviewer', password: 'tviewpass123', role: 'user' }) });
  assert.strictEqual(add.status, 200);

  const vl = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tviewer', password: 'tviewpass123' }) });
  const viewer = await vl.json();
  assert.strictEqual(vl.status, 200);
  assert.strictEqual(viewer.role, 'user');
  const V = { Authorization: 'Bearer ' + viewer.accessToken };

  const getHealth = await fetch(BASE + '/api/health', { headers: V });
  assert.strictEqual(getHealth.status, 200, 'viewer dapat GET health');

  const post = await fetch(BASE + '/api/backup', { method: 'POST', headers: V });
  assert.strictEqual(post.status, 403, 'viewer tidak boleh POST');

  const delUsers = await fetch(BASE + '/api/users', { method: 'DELETE', headers: { ...V, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin' }) });
  assert.strictEqual(delUsers.status, 403);

  // bersihkan user test
  await fetch(BASE + '/api/users', { method: 'DELETE', headers: { Authorization: 'Bearer ' + admin.accessToken, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ username: 'tviewer' }) });
});

test('[PI-HOLE] Endpoint health → health publik, detail Pi-hole butuh token', async () => {
  // /api/health tetap publik untuk probe monitoring.
  {
    const { status } = await jreq('GET', '/api/health', { auth: false });
    assert.strictEqual(status, 200, '/api/health harus tetap publik');
  }
  // Endpoint Pi-hole membocorkan URL internal, status container, dan proses
  // pemilik port 53. Frontend sudah mengirim token, jadi tidak perlu publik.
  for (const p of ['/api/pihole/health', '/api/apps/pihole/status', '/api/apps/pihole/health']) {
    const anon = await jreq('GET', p, { auth: false });
    assert.strictEqual(anon.status, 401, p + ' harus 401 tanpa token');
    const authed = await jreq('GET', p);
    assert.strictEqual(authed.status, 200, p + ' harus 200 dengan token admin');
  }
});

test('[PI-HOLE] Proxy stats/summary (auth) → 200 + data', async (t) => {
  // Bedakan:
  //  - FTL/container Pi-hole benar-benar tidak sehat/environment tanpa Pi-hole
  //    -> SKIP (ketergantungan environment yang sah).
  //  - FTL SEHAT tapi proxy kembali non-200 -> GAGAL (regresi nyata), TIDAK di-skip.
  // Endpoint ini butuh token sejak allowlist Pi-hole diperketat.
  const h = await jreq('GET', '/api/apps/pihole/health').then(r => r.data).catch(() => ({ ok: false }));
  if (!h || h.ok === false) return t.skip('Pi-hole/FTL tidak sehat (environment); summary tidak dapat diuji');

  const { status, data } = await jreq('GET', '/api/ph/stats/summary');
  assert.strictEqual(status, 200, 'proxy mesti 200 saat FTL sehat, dapat: ' + status);
  assert.ok(data.queries || data.gravity, 'data summary mesti ada');
});

test('[DASHBOARD] /api/system → 200 + angka aktual', async () => {
  const { status, data } = await jreq('GET', '/api/system');
  assert.strictEqual(status, 200);
  assert.ok(typeof data.cpu_load === 'number');
  assert.ok(data.ram && typeof data.ram.percentage === 'number');
  assert.ok(Array.isArray(data.disks));
});

test('[DOCKER] Container id valid tapi tak ada → 404/500 (bukan crash)', async () => {
  const { status } = await jreq('POST', '/api/containers/deadbeefdeadbeef/start', { body: {} });
  assert.ok([404, 500].includes(status), 'dapat: ' + status);
});

test('[GEN] Health → 200 (infrastruktur AMDAL)', async () => {
  const { status, data } = await jreq('GET', '/api/health', { auth: false });
  assert.strictEqual(status, 200);
});