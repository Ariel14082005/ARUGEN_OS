'use strict';
/* ============================================================
 * SECURITY TESTS — RBAC: admin-only data-read endpoints
 * Endpoint ekspos data admin (topologi jaringan, container,
 * storage/disk, app catalog, NPM/update status) HARUS admin-only
 * (defense-in-depth — UI halaman tsb data-admin, API juga enforce,
 * konsisten dgn /api/system/config, /api/diag, /api/logs/security):
 *   admin -> 200 ; role user -> 403 ; anonim -> 401.
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

const ADMIN_ONLY_ENDPOINTS = [
  '/api/network/interfaces',
  '/api/network/vlans',
  '/api/containers',
  '/api/storage',
  '/api/apps/catalog',
  '/api/proxy/status',
  '/api/update/status',
  '/api/backup',
  // Postur keamanan host: aturan allow/deny + port + CIDR + status chain
  // iptables. Konsumen UI-nya halaman 'network' yang sudah data-admin.
  '/api/firewall'
];

let admin = null;

async function login(u, p) {
  return (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json());
}
function jreq(method, url, token, body, csrf) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  if (csrf) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
}

before(async () => {
  admin = await login(ADMIN_USER, ADMIN_PW);
  if (!admin.accessToken) throw new Error('Login admin gagal di RBAC test');
});

for (const ep of ADMIN_ONLY_ENDPOINTS) {
  test(`[RBAC] anonim ${ep} ditolak (401)`, async () => {
    const r = await fetch(BASE + ep);
    assert.strictEqual(r.status, 401);
  });

  test(`[RBAC] role user ${ep} ditolak (403)`, async () => {
    const uname = 'rba_' + Date.now().toString(36);
    const mk = await jreq('POST', '/api/users', admin.accessToken, { username: uname, password: 'rbaviewpass123', role: 'user' }, admin.csrf);
    try {
      const vu = await login(uname, 'rbaviewpass123');
      const r = await fetch(BASE + ep, { headers: { 'Authorization': 'Bearer ' + vu.accessToken } });
      assert.strictEqual(r.status, 403, ep + ' HRUS 403 utk role user, dapat: ' + r.status);
    } finally {
      await jreq('DELETE', '/api/users', admin.accessToken, { username: uname }, admin.csrf);
    }
  });

  test(`[RBAC] admin ${ep} diizinkan (200)`, async () => {
    const r = await fetch(BASE + ep, { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
    assert.strictEqual(r.status, 200, ep + ' HRUS 200 utk admin, dapat: ' + r.status);
  });
}