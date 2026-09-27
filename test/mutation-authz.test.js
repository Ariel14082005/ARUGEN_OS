'use strict';
/* ============================================================
 * SECURITY TESTS — CSRF + RBAC pada SELURUH endpoint mutasi.
 *
 * server.js menerapkan satu middleware global di app.use('/api'): setiap
 * mutasi (POST/PUT/PATCH/DELETE) wajib role=admin DAN header
 * X-CSRF-Token yang cocok. Test ini memverifikasi pandangan itu dari
 * LUAR, bukan dari middleware-nya sendiri, sehingga jadi regression test
 * struktural: daftar route diparse langsung dari server.js, jadi route
 * mutasi baru otomatis ikut diuji.
 *
 * KEAMANAN test: HANYA jalur PENOLAKAN yang dikirim terhadap route yang
 * diuji. Semua permintaan itu ditolak di middleware, jadi handler tidak
 * pernah tereksekusi — tidak ada reboot, update, backup, restore, atau
 * perubahan firewall/VLAN yang benar-benar terjadi. Tidak pernah mengirim
 * admin+CSRF yang valid ke route yang diuji.
 * Satu-satunya mutasi yang diterima adalah pembuatan user viewer sekali
 * (POST /api/users) untuk mendapat token non-admin, pada instance test
 * sementara yang sama seperti test RBAC yang sudah ada.
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';
const SERVER_SRC = path.join(__dirname, '..', 'server.js');

// Path yang memang TANPA token (auth publik): tidak wajib admin+CSRF.
const TOKENLESS = new Set(['/api/login', '/api/refresh']);

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Parse daftar route mutasi dari sumber server.js.
function discoverMutations() {
  const src = fs.readFileSync(SERVER_SRC, 'utf8');
  const out = [];
  const re = /app\.(post|put|patch|delete)\(\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out.push({ method: m[1].toUpperCase(), path: m[2] });
  }
  return out;
}

// Express memakai :param; ganti dengan nilai tiruan agar URL-nya cocok pola.
function concrete(p) {
  return p.replace(/:[A-Za-z0-9_]+/g, 'dummy');
}

const MUTATIONS = discoverMutations().filter(r => r.path.startsWith('/api/') && !TOKENLESS.has(r.path));

let admin = null;

function jreq(method, url, token, csrf) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  if (csrf !== undefined) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + url, { method, headers: h, body: method === 'GET' ? undefined : '{}' });
}

before(async () => {
  admin = await (await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PW })
  })).json();
  if (!admin.accessToken) throw new Error('Login admin gagal di mutation-authz test');
});

// Cegah parser ini diam-diam gagal menemukan route (regresi diam-diam).
test('[CSRF] parser menemukan route mutasi yang diharapkan', () => {
  assert.ok(MUTATIONS.length >= 21,
    'harus menemukan >=21 route mutasi terproteksi, dapat: ' + MUTATIONS.length);
  for (const r of MUTATIONS) assert.ok(r.path.startsWith('/api/'), 'path di luar /api: ' + r.path);
  // Guard: login/refresh memang publik, tidak boleh ikut dihitung.
  assert.ok(!MUTATIONS.some(r => r.path === '/api/login'), '/api/login tidak boleh dihitung');
  assert.ok(!MUTATIONS.some(r => r.path === '/api/refresh'), '/api/refresh tidak boleh dihitung');
});

for (const { method, path: p } of MUTATIONS) {
  const url = concrete(p);

  test(`[CSRF] ${method} ${p} tanpa token ditolak (401)`, async () => {
    const r = await jreq(method, url, null);
    assert.strictEqual(r.status, 401, `${method} ${url} harus 401 tanpa token, dapat: ${r.status}`);
  });

  test(`[CSRF] ${method} ${p} tanpa header CSRF ditolak (403)`, async () => {
    // Admin sah tapi TANPA X-CSRF-Token: form cross-origin tidak bisa set header ini.
    const r = await jreq(method, url, admin.accessToken, undefined);
    assert.strictEqual(r.status, 403, `${method} ${url} harus 403 tanpa CSRF, dapat: ${r.status}`);
  });

  test(`[CSRF] ${method} ${p} dengan CSRF salah ditolak (403)`, async () => {
    const r = await jreq(method, url, admin.accessToken, 'token-palsu-123');
    assert.strictEqual(r.status, 403, `${method} ${url} harus 403 dengan CSRF salah, dapat: ${r.status}`);
  });
}

test('[CSRF] role user ditolak pada setiap mutasi (RBAC)', async () => {
  const uname = 'maz_' + Date.now().toString(36);
  // Satu-satunya mutasi yang diterima: buat user viewer sekali di instance test
  // sementara, agar ada token non-admin untuk diuji.
  const created = await fetch(BASE + '/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf },
    body: JSON.stringify({ username: uname, password: 'mazviewerpass123', role: 'user' })
  });
  assert.ok([200, 201].includes(created.status), 'gagal membuat user viewer: ' + created.status);
  const vu = await (await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, password: 'mazviewerpass123' })
  })).json();
  assert.ok(vu.accessToken, 'login viewer gagal');

  const failures = [];
  for (const { method, path: p } of MUTATIONS) {
    // CSRF ikut dikirim agar yang diuji murni-role, bukan CSRF.
    const r = await jreq(method, concrete(p), vu.accessToken, vu.csrf);
    if (r.status !== 403) failures.push(`${method} ${p} -> ${r.status}`);
  }
  assert.deepStrictEqual(failures, [], 'role user harus 403 di semua mutasi, gagal: ' + failures.join('; '));
});
