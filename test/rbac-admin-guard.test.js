'use strict';
/* ============================================================
 * RBAC STATIC GUARD (audit D02 PHASE 00701-00750)
 *
 * Middleware global /api hanya memaksa role admin untuk method
 * mutasi (POST/PUT/PATCH/DELETE). GET apa pun tetap bisa dipakai
 * role 'user' selama membawa token. Karena itu setiap endpoint
 * GET yang mengembalikan data admin (topologi jaringan, interface,
 * container, disk, app catalog, log, audit, file) WAJIB punya
 * guard sendiri di handler-nya.
 *
 * Test ini membaca source server.js dan memastikan tiap endpoint
 * sensitif memiliki requireAdmin/requireAuth pada baris-baris
 * pertama handler. Regresi = endpoint diam-diam terbuka ke role
 * 'user'.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

// Ambil badan handler (maks 12 baris setelah deklarasi route).
function handlerHead(route) {
  const idx = src.indexOf(route);
  if (idx === -1) return null;
  return src.slice(idx, idx + 1600).split('\n').slice(0, 12).join('\n');
}

const GUARDED = /require(Admin|Auth)\(req, res\)|req\.tokenRec\?\.role !== 'admin'/;

const SENSITIVE_GET = [
  '/api/system/network',
  '/api/network/interfaces',
  '/api/network/vlans',
  '/api/containers',
  '/api/storage',
  '/api/apps/catalog',
  '/api/files',
  '/api/logs/security',
  '/api/audit',
  '/api/diag'
];

for (const ep of SENSITIVE_GET) {
  test(`[RBAC] GET ${ep} punya guard admin di handler`, () => {
    const head = handlerHead(`app.get('${ep}'`);
    assert.ok(head, `route ${ep} tidak ditemukan di server.js`);
    assert.match(head, GUARDED, `${ep} tidak memaksa admin -> role 'user' bisa membaca data admin`);
  });
}

test('[RBAC] mutasi /api/network/vlan punya guard admin eksplisit', () => {
  for (const r of ["app.post('/api/network/vlan'", "app.delete('/api/network/vlan'"]) {
    const head = handlerHead(r);
    assert.ok(head, `route ${r} tidak ditemukan`);
    assert.match(head, GUARDED, `${r} tanpa guard admin`);
  }
});
