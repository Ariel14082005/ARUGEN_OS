'use strict';
/* ============================================================
 * SECURITY TESTS — RBAC: admin-only network read endpoints
 * GET /api/network/interfaces & /api/network/vlans mengekspos
 * topologi (MAC/IP/netmask) & konfigurasi VLAN. UI network page
 * sudah data-admin, tapi API HARUS enforce juga (defense-in-depth,
 * konsisten dgn /api/system/config, /api/diag, /api/logs/security):
 *   admin -> 200 ; role user -> 403 ; anonim -> 401.
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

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
  if (!admin.accessToken) throw new Error('Login admin gagal di RBAC-network test');
});

for (const ep of ['/api/network/interfaces', '/api/network/vlans']) {
  test(`[RBAC] anonim ${ep} ditolak (401)`, async () => {
    const r = await fetch(BASE + ep);
    assert.strictEqual(r.status, 401);
  });

  test(`[RBAC] role user ${ep} ditolak (403)`, async () => {
    const uname = 'net_' + Date.now().toString(36);
    const mk = await jreq('POST', '/api/users', admin.accessToken, { username: uname, password: 'netviewpass123', role: 'user' }, admin.csrf);
    try {
      const vu = await login(uname, 'netviewpass123');
      const r = await fetch(BASE + ep, { headers: { 'Authorization': 'Bearer ' + vu.accessToken } });
      assert.strictEqual(r.status, 403, ep + ' HRUS ditolak utk role user, dapat: ' + r.status);
    } finally {
      await jreq('DELETE', '/api/users', admin.accessToken, { username: uname }, admin.csrf);
    }
  });

  test(`[RBAC] admin ${ep} diizinkan (200)`, async () => {
    const r = await fetch(BASE + ep, { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
    assert.strictEqual(r.status, 200, ep + ' HRUS 200 utk admin, dapat: ' + r.status);
  });
}