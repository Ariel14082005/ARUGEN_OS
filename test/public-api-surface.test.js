'use strict';
/* ============================================================
 * PUBLIC API SURFACE — endpoint /api yang dapat dibaca TANPA token.
 *
 * server.js:~311 memakai satu middleware global `app.use('/api', ...)` dengan
 * daftar path yang dikecualikan dari auth. Setiap entri daftar itu adalah data
 * yang bisa dibaca siapa pun yang bisa menjangkau perangkat — jadi daftarnya
 * harus sekecil mungkin, dan setiap perubahan harus disengaja.
 *
 * Test ini mengunci daftar itu dari dua sisi:
 *  1) STRUKTURAL — daftar di server.js harus persis sama dengan yang disetujui.
 *     Menambah endpoint publik jadi perubahan yang terlihat di review.
 *  2) BLACK-BOX — tanpa token, path /api di luar daftar itu HARUS 401.
 *     Ini juga otomatis berlaku untuk route yang belum ada, jadi endpoint
 *     yang belum ditulis pun tidak bisa "bocor" nanti.
 *
 * Keamanan: hanya request GET tanpa token. Tidak ada mutasi, tidak ada
 * perubahan state, dan instance yang diuji adalah server temporer.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const SERVER_SRC = path.join(__dirname, '..', 'server.js');

// Daftar publik yang disetujui. Mengubahnya berarti mengubah kebijakan
// keamanan, jadi harus lewat review — itulah gunanya test ini.
const APPROVED_PUBLIC = [
  '/login',            // cara memperoleh token
  '/refresh',          // perpanjangan sesi
  '/health',           // probe liveness untuk monitoring
  '/health/ready',     // readiness; cek token dilakukan di dalam handler
  '/bootstrap',        // layar installer, berjalan sebelum login
  '/system/uptime'     // hanya angka uptime
];

// Path yang membocorkan bila publik: URL internal Pi-hole, topologi LAN,
// container & proses pemilik port 53, data query.
const MUST_BE_PRIVATE = [
  '/api/pihole/health',
  '/api/apps/pihole/status',
  '/api/apps/pihole/health',
  '/api/system',
  '/api/services',
  '/api/firewall',
  '/api/backup',
  '/api/users',
  '/api/security/logs',
  '/api/files',
  '/api/update/status'
];

// Path publik yang diuji dengan GET dan harus TIDAK 401.
const PUBLIC_GET = [
  '/api/health',
  '/api/health/ready',
  '/api/bootstrap',
  '/api/system/uptime'
];

function anon(method, p) {
  return fetch(BASE + p, { method }).then(r => r.status).catch(() => 0);
}

test('allowlist publik di server.js persis sama dengan daftar yang disetujui', () => {
  const src = fs.readFileSync(SERVER_SRC, 'utf8');
  // Parser sengaja tidak bergantung pada jarak/komentar: cari array literal yang
  // dipakai `.includes(req.path)` di dalam blok app.use('/api').
  const middlewareAt = src.indexOf("app.use('/api'");
  assert.ok(middlewareAt > -1, 'middleware global /api harus ada');
  const tail = src.slice(middlewareAt);
  const nextUse = tail.indexOf('app.use(', 1);
  const block = nextUse > -1 ? tail.slice(0, nextUse) : tail;
  const m = block.match(/\[([^\]]*)\]\.includes\(req\.path\)/);
  assert.ok(m, 'harus bisa menemukan allowlist di middleware global /api');
  const actual = m[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  assert.deepStrictEqual(actual.slice().sort(), APPROVED_PUBLIC.slice().sort(),
    'allowlist berubah. Endpoint publik baru = data yang bisa dibaca tanpa login; '
    + 'actual: ' + JSON.stringify(actual));
  // Tidak boleh ada allowlist yangackages path '.' atau prefix '/' yang longgar.
  assert.ok(!actual.includes('.'), "allowlist tidak boleh berisi '.' (mengecualikan semua path)");
});

test('path /api di luar daftar publik ditolak 401 tanpa token', async () => {
  for (const p of MUST_BE_PRIVATE) {
    assert.strictEqual(await anon('GET', p), 401, p + ' harus 401 tanpa token');
  }
});

test('path publik tetap bisa dibaca tanpa token (tidak rusak auth)', async () => {
  for (const p of PUBLIC_GET) {
    const st = await anon('GET', p);
    assert.notStrictEqual(st, 401, p + ' harus tetap publik (tidak 401)');
    assert.notStrictEqual(st, 0, p + ' harus respons, bukan gagal koneksi');
  }
});

test('path publik tidak membocorkan data internal', async () => {
  // /api/system/uptime hanya boleh berisi angka uptime.
  const r = await fetch(BASE + '/api/system/uptime').then(r => r.json()).catch(() => null);
  assert.ok(r, 'uptime harus mengembalikan JSON');
  const keys = Object.keys(r);
  assert.deepStrictEqual(keys.filter(k => !/^uptime_/.test(k)), [],
    'endpoint publik tidak boleh mengembalikan field lain: ' + JSON.stringify(keys));
  // /api/health tidak boleh membocorkan path/versi/hostname.
  const h = await fetch(BASE + '/api/health').then(r => r.json()).catch(() => null);
  const serialized = JSON.stringify(h || {});
  for (const leak of ['/mnt/harddisk', 'ADMIN_HASH', 'PIHOLE_PASSWORD', '127.0.0.1', 'password']) {
    assert.ok(!serialized.includes(leak), '/api/health jangan bocorkan ' + leak + ': ' + serialized.slice(0, 200));
  }
});

test('path yang tidak ada di /api juga 401 tanpa token (fail-closed)', async () => {
  for (const p of ['/api/does-not-exist', '/api/nope/deep/path', '/api/users/doesnotexist']) {
    assert.strictEqual(await anon('GET', p), 401, p + ' harus 401, bukan 404/200');
  }
});

// Path statis yang TIDAK boleh bisa diunduh. /.env holds ADMIN_HASH and
// PIHOLE_PASSWORD, and the whole install tree sits above the served folder.
const STATIC_MUST_404 = [
  '/.env',
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/services/update.js',
  '/services/paths.js',
  '/.git/config',
  '/.git/HEAD',
  '/data/users.json',
  '/%2e%2e/%2e%2e/.env',
  '/js/%2e%2e/%2e%2e/.env',
  '/branding/%2e%2e/.env',
  '/themes/../.env',
  '/branding/../server.js'
];

test('permukaan statis tidak menyajikan source, .env, atau .git', async () => {
  for (const p of STATIC_MUST_404) {
    const r = await fetch(BASE + p, { redirect: 'manual' });
    assert.strictEqual(r.status, 404, p + ' harus 404, bukan ' + r.status);
    const body = await r.text();
    for (const leak of ['ADMIN_HASH', 'PIHOLE_PASSWORD', '"dependencies"', 'root:x:']) {
      assert.ok(!body.includes(leak), p + ' jangan bocorkan ' + leak);
    }
  }
});

test('aset statis yang sah tetap disajikan (tidak over-block)', async () => {
  for (const p of ['/index.html', '/manifest.json', '/sw.js']) {
    const r = await fetch(BASE + p);
    assert.strictEqual(r.status, 200, p + ' harus tetap 200');
  }
});
